// Mail keys and envelopes: Ed25519 signing keys and age encryption keys in
// <store>/.keys, and the versioned envelope that signs every field.

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Decrypter, Encrypter, generateX25519Identity, identityToRecipient } from "age-encryption";

export type SignedMessage = {
  version: 1;
  from: string;
  timestamp: string;
  message: string;
  signature: string;
  publicKey: string;
  encryptionKey: string;
  recipient: string;
  encrypted: boolean;
};

export type Keys = {
  signing: KeyObject;
  publicKey: string;
  ageIdentity: string;
  encryptionKey: string;
};

const b64url = (hex: string) => Buffer.from(hex, "hex").toString("base64url");

export function publicKeyObject(hex: string): KeyObject {
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: b64url(hex) }, format: "jwk" });
}

export async function generateKeys(storeDir: string): Promise<{ publicKey: string; encryptionKey: string }> {
  const dir = join(storeDir, ".keys");
  mkdirSync(storeDir, { recursive: true, mode: 0o700 });
  mkdirSync(dir, { mode: 0o700 });
  const { privateKey } = generateKeyPairSync("ed25519");
  const jwk = privateKey.export({ format: "jwk" });
  const privateHex = Buffer.from(jwk.d!, "base64url").toString("hex");
  const publicHex = Buffer.from(jwk.x!, "base64url").toString("hex");
  const identity = await generateX25519Identity();
  const recipient = await identityToRecipient(identity);
  const secret = (name: string, value: string) => {
    writeFileSync(join(dir, name), value, { mode: 0o600 });
    chmodSync(join(dir, name), 0o600);
  };
  secret("private.key", privateHex);
  writeFileSync(join(dir, "public.key"), publicHex);
  secret("age.key", identity);
  writeFileSync(join(dir, "age.pub"), recipient);
  return { publicKey: publicHex, encryptionKey: recipient };
}

export async function loadKeys(storeDir: string): Promise<Keys> {
  const read = (name: string) => {
    const path = join(storeDir, ".keys", name);
    const st = lstatSync(path);
    if (!st.isFile() || ((name === "private.key" || name === "age.key") && (st.mode & 0o077))) throw new Error(`unsafe key file permissions: ${name}`);
    return readFileSync(path, "utf8").trim();
  };
  const publicKey = read("public.key");
  const signing = createPrivateKey({
    key: { kty: "OKP", crv: "Ed25519", d: b64url(read("private.key")), x: b64url(publicKey) },
    format: "jwk",
  });
  const ageIdentity = read("age.key");
  const encryptionKey = read("age.pub");
  if (await identityToRecipient(ageIdentity) !== encryptionKey || createPublicKey(signing).export({ format: "jwk" }).x !== b64url(publicKey)) throw new Error("mail key pair does not match");
  return { signing, publicKey, ageIdentity, encryptionKey };
}

// Domain-separated, unambiguous envelope. Every field that affects identity,
// encryption or interpretation is signed, including the intended age recipient.
export function signaturePayload(m: Omit<SignedMessage, "signature">): Buffer {
  return Buffer.from(JSON.stringify(["clamclaw-mail-v1", m.version, m.from, m.timestamp, m.publicKey, m.encryptionKey, m.recipient, m.encrypted, m.message]));
}

function signed(keys: Keys, from: string, message: string, recipient: string, encrypted: boolean): SignedMessage {
  const envelope = { version: 1 as const, from, timestamp: new Date().toISOString(), message, publicKey: keys.publicKey, encryptionKey: keys.encryptionKey, recipient, encrypted };
  const signature = sign(null, signaturePayload(envelope), keys.signing).toString("base64");
  return { ...envelope, signature };
}

// Retained for offline signing tests; the mailbox accepts encrypted mail only.
export function signMessage(keys: Keys, from: string, text: string): SignedMessage {
  return signed(keys, from, text, "", false);
}

export function validAgeRecipient(key: unknown): key is string {
  if (typeof key !== "string" || !/^age1[0-9a-z]{58}$/.test(key)) return false;
  try { new Encrypter().addRecipient(key); return true; } catch { return false; }
}

export async function signAndEncrypt(keys: Keys, from: string, text: string, recipientAgeKey: string): Promise<SignedMessage> {
  if (!validAgeRecipient(recipientAgeKey)) throw new Error("invalid recipient age key");
  const e = new Encrypter();
  e.addRecipient(recipientAgeKey);
  const ciphertext = await e.encrypt(text);
  return signed(keys, from, Buffer.from(ciphertext).toString("base64"), recipientAgeKey, true);
}

export function verifyMessage(m: SignedMessage): boolean {
  try {
    if (m.version !== 1 || !/^[0-9a-f]{64}$/.test(m.publicKey) || !validAgeRecipient(m.encryptionKey)) return false;
    if (typeof m.encrypted !== "boolean" || (m.encrypted ? !validAgeRecipient(m.recipient) : m.recipient !== "")) return false;
    const sig = Buffer.from(m.signature, "base64");
    if (sig.length !== 64 || sig.toString("base64") !== m.signature) return false;
    return verify(null, signaturePayload(m), publicKeyObject(m.publicKey), sig);
  } catch {
    return false;
  }
}

export async function decryptMessage(keys: Keys, m: SignedMessage): Promise<string> {
  if (!m.encrypted || m.recipient !== keys.encryptionKey) throw new Error("mail is not encrypted for this mailbox");
  const ciphertext = Buffer.from(m.message, "base64");
  if (ciphertext.toString("base64") !== m.message) throw new Error("noncanonical ciphertext");
  const d = new Decrypter();
  d.addIdentity(keys.ageIdentity);
  return new TextDecoder("utf-8", { fatal: true }).decode(await d.decrypt(ciphertext));
}

/** Stable across re-signing for an offline recipient. */
export function messageId(m: SignedMessage): string {
  return createHash("sha256").update(JSON.stringify([m.publicKey, m.recipient, m.message])).digest("hex");
}

/** Refresh only the signed timestamp of an already encrypted queued envelope. */
export function refreshMessage(keys: Keys, m: SignedMessage): SignedMessage {
  if (!verifyMessage(m) || m.publicKey !== keys.publicKey || !m.encrypted) throw new Error("invalid queued message");
  const updated = { ...m, timestamp: new Date().toISOString() };
  return { ...updated, signature: sign(null, signaturePayload(updated), keys.signing).toString("base64") };
}

/** Short key id (the `sender_id` shown on mail): lowercase hex of the first 4 bytes of SHA-256 of the input. */
export function fingerprint(publicKeyHex: string): string {
  return createHash("sha256").update(publicKeyHex).digest("hex").slice(0, 8);
}
