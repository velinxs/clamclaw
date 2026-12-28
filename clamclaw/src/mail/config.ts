// The mailbox: mail.json, signed public address cards, and peers added by URL
// after a fingerprint check.

import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { createHash, randomUUID, sign, verify } from "node:crypto";
import { readJsonLimited } from "./http.ts";
import { prepareMailStorage } from "./storage.ts";
import type { Peer } from "./postmaster.ts";
import { generateKeys, loadKeys, validAgeRecipient, publicKeyObject, type Keys } from "./wire.ts";

export type MailConfig = { name: string; workspaceDir: string; peers: Peer[]; archiveSent?: boolean; knownOnly?: boolean; keepQuarantined?: boolean; publicUrl?: string; ldapDirectory?: { uri: string; baseDN: string } };
export const defaultStore = () => join(homedir(), ".openclaw", "clamclaw");

export function endpoint(value: string): URL {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash || /[*?\[\]]/.test(url.hostname)) {
    throw new Error('peer endpoint must be an HTTP(S) origin with no path, credentials, query or fragment');
  }
  return url;
}

export function cardFingerprint(publicKey: string, encryptionKey: string): string {
  return createHash('sha256').update(`${publicKey.toLowerCase()}\n${encryptionKey}`).digest('hex');
}

export function readConfig(store: string): MailConfig {
  const path = join(store, 'mail.json');
  if (!existsSync(path)) throw new Error('mailbox is not initialized; run clamclaw mail init <name>');
  const config = JSON.parse(readFileSync(path, 'utf8')) as MailConfig;
  if (!config || typeof config.name !== 'string' || typeof config.workspaceDir !== 'string' || !Array.isArray(config.peers)) throw new Error('invalid mailbox configuration');
  return config;
}

export function saveConfig(store: string, config: MailConfig) {
  const temp = join(store, `mail-${randomUUID()}.tmp`);
  writeFileSync(temp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  renameSync(temp, join(store, 'mail.json'));
}

/** What the mail server does with senders it does not know and mail the scanner flags. */
export type MailPolicy = {
  /** true: refuse anyone whose signing key is not in the peer list. */
  knownOnly: boolean;
  /** true: keep the full flagged message in <store>/quarantine/. false: throw the message away. */
  keepQuarantined: boolean;
};

/** Takes the mailbox settings and returns the two policy choices.
 * A missing setting, or a value that is not exactly true or false (a typo in a
 * hand-edited file), gives the closed choice: refuse strangers, keep nothing. */
export function mailPolicy(config: MailConfig): MailPolicy {
  return { knownOnly: config.knownOnly !== false, keepQuarantined: config.keepQuarantined === true };
}

/** Changes only the policy choices that are given, saves mail.json, and returns
 * the resulting policy. A running mail server reads the file for each message,
 * so the next message is judged by the new choices. */
export function updatePolicy(store: string, changes: Partial<MailPolicy>): MailPolicy {
  const config = readConfig(store);
  if (changes.knownOnly !== undefined) config.knownOnly = changes.knownOnly;
  if (changes.keepQuarantined !== undefined) config.keepQuarantined = changes.keepQuarantined;
  saveConfig(store, config);
  return mailPolicy(config);
}

/** Creates a mailbox: makes the store and workspace folders, generates keys if
 * there are none, writes mail.json with an empty peer list, and returns the
 * signed address card. Refuses if the mailbox already exists. */
export async function initMail(store: string, name: string, workspace: string, archiveSent = false, knownOnly = true, publicUrl?: string, keepQuarantined = false) {
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(name)) throw new Error('invalid mailbox name');
  const url = publicUrl ? endpoint(publicUrl).origin : undefined;
  prepareMailStorage(store, workspace);
  if (existsSync(join(store, 'mail.json'))) throw new Error('mailbox already initialized');
  if (!existsSync(join(store, '.keys', 'private.key'))) await generateKeys(store);
  const keys = await loadKeys(store);
  saveConfig(store, { name, workspaceDir: resolve(workspace), peers: [], archiveSent, knownOnly, keepQuarantined, publicUrl: url });
  return addressCard(name, keys, url);
}

export type AddressCard = { version: 1; publicUrl?: string; name: string; publicKey: string; encryptionKey: string; fingerprint: string; signature: string };
const cardData = (card: Omit<AddressCard, 'signature'>) => Buffer.from(JSON.stringify(['clamclaw-card-v1', card.version, card.name, card.publicKey, card.encryptionKey, card.fingerprint, card.publicUrl ?? null]));
export function addressCard(name: string, keys: Keys, publicUrl?: string): AddressCard {
  const card = { version: 1 as const, publicUrl, name, publicKey: keys.publicKey, encryptionKey: keys.encryptionKey, fingerprint: cardFingerprint(keys.publicKey, keys.encryptionKey) };
  return { ...card, signature: sign(null, cardData(card), keys.signing).toString('base64') };
}

export async function fetchCard(address: string): Promise<AddressCard> {
  const url = endpoint(address);
  const res = await fetch(new URL('/config', url), { redirect: 'error', signal: AbortSignal.timeout(10_000) });
  if (!res.ok) { await res.body?.cancel(); throw new Error(`peer config HTTP ${res.status}`); }
  const card = validateCard(await readJsonLimited(res));
  if (card.publicUrl !== undefined && endpoint(card.publicUrl).origin !== url.origin) throw new Error('invalid peer card origin');
  return card;
}

export function validateCard(value: unknown): AddressCard {
  const card = value as AddressCard;
  if (!card || card.version !== 1 || (card.publicUrl !== undefined && typeof card.publicUrl !== 'string') || typeof card.name !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(card.name) || typeof card.publicKey !== 'string' || !/^[0-9a-f]{64}$/.test(card.publicKey) || !validAgeRecipient(card.encryptionKey) || card.fingerprint !== cardFingerprint(card.publicKey, card.encryptionKey) || typeof card.signature !== 'string') throw new Error('invalid peer card');
  if (card.publicUrl !== undefined) endpoint(card.publicUrl);
  const sig = Buffer.from(card.signature, 'base64');
  if (sig.length !== 64 || sig.toString('base64') !== card.signature || !verify(null, cardData(card), publicKeyObject(card.publicKey), sig)) throw new Error('invalid peer card signature');
  const { version, name, publicKey, encryptionKey, fingerprint, signature, publicUrl } = card;
  return { version, name, publicKey, encryptionKey, fingerprint, signature, publicUrl };
}

export async function addPeer(store: string, address: string, expected: string, trusted = false) {
  const url = endpoint(address);
  const card = await fetchCard(address);
  if (card.fingerprint !== expected.toLowerCase()) throw new Error(`fingerprint mismatch; peer supplied ${card.fingerprint}`);
  const cfg = readConfig(store);
  if (cfg.peers.some(p => p.name === card.name || p.publicKey.toLowerCase() === card.publicKey || p.encryptionKey === card.encryptionKey || (p.endpoint && endpoint(p.endpoint).origin === url.origin))) throw new Error('peer name, key or endpoint already registered');
  const peer: Peer = { name: card.name, publicKey: card.publicKey, encryptionKey: card.encryptionKey, endpoint: url.origin, trusted };
  cfg.peers.push(peer);
  saveConfig(store, cfg);
  return peer;
}

export function removePeer(store: string, name: string) {
  const cfg = readConfig(store);
  if (!cfg.peers.some(p => p.name === name)) throw new Error('unknown peer');
  cfg.peers = cfg.peers.filter(p => p.name !== name);
  saveConfig(store, cfg);
}
