// Optional LDAP directory: publish signed address cards in labeledURI and sync
// peers from them, verifying every card before anything is changed.

import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import { promisify } from 'node:util';
import { endpoint, readConfig, saveConfig, validateCard, type AddressCard } from './config.ts';
import { loadKeys } from './wire.ts';
import type { Peer } from './postmaster.ts';

const exec = promisify(execFile);
const MAX_CARDS = 1000;
const CARD_PREFIX = 'data:application/json;base64,';
const CARD_LABEL = ' Clamclaw-v1';

export type LdapDirectory = { uri: string; baseDN: string };
type LdapOptions = Partial<LdapDirectory> & { bindDN?: string; passwordFile?: string; anonymous?: boolean };

/** An RFC 2079 labeledURI value that contains a self-signed contact card. */
export function ldapCardValue(value: AddressCard): string {
  const card = validateCard(value);
  if (!card.publicUrl) throw new Error('directory cards require a signed public URL; initialize the mailbox with --url');
  if (card.publicUrl.length > 512) throw new Error('mailbox URL too long');
  return CARD_PREFIX + Buffer.from(JSON.stringify(card), 'utf8').toString('base64') + CARD_LABEL;
}

function decodeBase64(value: string): string {
  const bytes = Buffer.from(value, 'base64');
  if (!value || bytes.toString('base64') !== value) throw new Error('invalid base64 in LDAP directory');
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

export function cardsFromLdif(ldif: string): AddressCard[] {
  const cards: AddressCard[] = [];
  for (const line of ldif.replace(/\r?\n /g, '').split(/\r?\n/)) {
    if (/^ref:|^labeledURI;/i.test(line)) throw new Error('LDAP directory snapshot may be incomplete');
    const match = /^labeledURI:(:?) ?(.*)$/i.exec(line);
    if (!match) continue;
    const value = match[1] ? decodeBase64(match[2]) : match[2];
    if (!value.endsWith(CARD_LABEL)) continue;
    if (!value.startsWith(CARD_PREFIX) || value.length > 4096) throw new Error('invalid Clamclaw LDAP card');
    const card = validateCard(JSON.parse(decodeBase64(value.slice(CARD_PREFIX.length, -CARD_LABEL.length))));
    if (!card.publicUrl || card.publicUrl.length > 512) throw new Error('directory card requires a signed mailbox URL');
    cards.push(card);
    if (cards.length > MAX_CARDS) throw new Error('LDAP directory exceeds 1000 contacts');
  }
  return cards;
}

function ldapSource(uri: string, baseDN: string): LdapDirectory {
  const url = new URL(uri);
  if (!['ldaps:', 'ldap:'].includes(url.protocol) || !url.hostname || url.username || url.password ||
      (url.pathname !== '' && url.pathname !== '/') || url.search || url.hash || !baseDN.trim() || baseDN.includes('\0')) {
    throw new Error('provide an LDAP(S) server URI and a dedicated directory base DN');
  }
  return { uri: url.href.replace(/\/$/, ''), baseDN };
}

function matches(a: LdapDirectory, b: LdapDirectory) {
  return a.uri === b.uri && a.baseDN === b.baseDN;
}

async function queryDirectory(source: LdapDirectory, options: LdapOptions): Promise<AddressCard[]> {
  const args = ['-LLL', '-o', 'ldif-wrap=no', '-o', 'nettimeout=5', '-o', 'referrals=no',
    '-H', source.uri, '-b', source.baseDN, '-s', 'sub', '-a', 'never', '-l', '10', '-z', String(MAX_CARDS)];
  // LDAP over port 389 must negotiate TLS successfully before binding.
  if (source.uri.startsWith('ldap:')) args.push('-ZZ');
  if (options.bindDN || options.passwordFile) {
    if (!options.bindDN || !options.passwordFile || options.anonymous) throw new Error('simple LDAP bind requires both --ldap-bind-dn and --ldap-password-file');
    const file = statSync(options.passwordFile);
    if (!file.isFile() || (file.mode & 0o077) !== 0 || file.size === 0) throw new Error('LDAP password file must be a nonempty private file (mode 0600)');
    args.push('-x', '-D', options.bindDN, '-y', options.passwordFile);
  } else if (options.anonymous) args.push('-x');
  else args.push('-Q', '-Y', 'GSSAPI'); // existing Kerberos credentials, e.g. from kinit
  args.push('(labeledURI=*)', 'labeledURI');
  let stdout: string;
  try {
    ({ stdout } = await exec('ldapsearch', args, {
      encoding: 'utf8', timeout: 20_000, maxBuffer: 2 * 1024 * 1024,
      env: { ...process.env, LDAPTLS_REQCERT: 'demand', LDAPTLS_REQSAN: 'demand', LDAPREFERRALS: 'off' },
    }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('install the OpenLDAP ldapsearch client on the host');
    throw new Error('LDAP search failed; verify directory TLS, bind credentials, base DN and result limits');
  }
  return cardsFromLdif(stdout);
}

function overlaps(a: AddressCard | Peer, b: AddressCard | Peer) {
  const origin = (p: AddressCard | Peer) => 'version' in p ? p.publicUrl : p.endpoint;
  return a.name === b.name || a.publicKey === b.publicKey ||
    a.encryptionKey === b.encryptionKey || (!!origin(a) && !!origin(b) && endpoint(origin(a)!).origin === endpoint(origin(b)!).origin);
}

/** Reconcile only LDAP-discovered peers. Preserve manual pins and trust settings.
 * The directory administrator controls membership, never the mail private keys. */
export async function syncDirectory(store: string, options: LdapOptions): Promise<Peer[]> {
  const initial = readConfig(store);
  const uri = options.uri ?? initial.ldapDirectory?.uri;
  const baseDN = options.baseDN ?? initial.ldapDirectory?.baseDN;
  if (!uri || !baseDN) throw new Error('provide --ldap-uri and --ldap-base-dn for the first directory sync');
  const source = ldapSource(uri, baseDN);
  if (initial.ldapDirectory && !matches(initial.ldapDirectory, source)) throw new Error('mailbox is already bound to another LDAP directory');
  const cards = await queryDirectory(source, options);
  const keys = await loadKeys(store);
  const current = readConfig(store);
  if (current.ldapDirectory && !matches(current.ldapDirectory, source)) throw new Error('mailbox is already bound to another LDAP directory');
  const peers = current.peers.filter(peer => peer.directory !== 'ldap');
  const seen: AddressCard[] = [];
  for (const card of cards) {
    if (seen.some(other => overlaps(other, card))) throw new Error('conflicting LDAP directory cards');
    seen.push(card);
    if (card.name === current.name && card.publicKey === keys.publicKey && card.encryptionKey === keys.encryptionKey) continue;
    if (card.name === current.name || card.publicKey === keys.publicKey || card.encryptionKey === keys.encryptionKey) throw new Error('directory conflicts with local identity');
    const match = peers.find(peer => overlaps(peer, card));
    const origin = endpoint(card.publicUrl!).origin;
    if (match) {
      if (match.name === card.name && match.publicKey === card.publicKey && match.encryptionKey === card.encryptionKey && match.endpoint === origin && !match.directory) continue;
      throw new Error(`directory conflicts with peer ${match.name}`);
    }
    peers.push({ name: card.name, publicKey: card.publicKey, encryptionKey: card.encryptionKey, endpoint: origin, trusted: false, directory: 'ldap' });
  }
  saveConfig(store, { ...current, peers, ldapDirectory: source });
  return peers;
}
