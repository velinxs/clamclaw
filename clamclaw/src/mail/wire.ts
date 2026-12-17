// OpenFused-compatible signed and encrypted messages.
//
// Matches velinxs/openfused rust-port/src/crypto.rs:
// - Ed25519 signature (base64) over `${from}\n${timestamp}\n${message}`
// - publicKey is the hex of the 32-byte Ed25519 public key
// - encrypt-then-sign: `message` is base64 of binary age ciphertext (X25519)
// - keys in <store>/.keys/{private.key, public.key} (hex) and {age.key, age.pub}

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Decrypter, Encrypter, generateX25519Identity, identityToRecipient } from "age-encryption";

export type SignedMessage = {
  from: string;
  timestamp: string;
  message: string;
  signature: string;
  publicKey: string;
  encryptionKey?: string;
  encrypted: boolean;
};

export type Keys = {
  signing: KeyObject;
  publicKey: string;
  ageIdentity: string;
  encryptionKey: string;
};

const b64url = (hex: string) => Buffer.from(hex, "hex").toString("base64url");

function publicKeyObject(hex: string): KeyObject {
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: b64url(hex) }, format: "jwk" });
}

export async function generateKeys(storeDir: string): Promise<{ publicKey: string; encryptionKey: string }> {
  const dir = join(storeDir, ".keys");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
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
  const read = (name: string) => readFileSync(join(storeDir, ".keys", name), "utf8").trim();
  const publicKey = read("public.key");
  const signing = createPrivateKey({
    key: { kty: "OKP", crv: "Ed25519", d: b64url(read("private.key")), x: b64url(publicKey) },
    format: "jwk",
  });
  return { signing, publicKey, ageIdentity: read("age.key"), encryptionKey: read("age.pub") };
}

const payload = (from: string, timestamp: string, message: string) => Buffer.from(`${from}\n${timestamp}\n${message}`);

function signed(keys: Keys, from: string, message: string, encrypted: boolean): SignedMessage {
  const timestamp = new Date().toISOString();
  const signature = sign(null, payload(from, timestamp, message), keys.signing).toString("base64");
  return { from, timestamp, message, signature, publicKey: keys.publicKey, encryptionKey: keys.encryptionKey, encrypted };
}

export function signMessage(keys: Keys, from: string, text: string): SignedMessage {
  return signed(keys, from, text, false);
}

export async function signAndEncrypt(keys: Keys, from: string, text: string, recipientAgeKey: string): Promise<SignedMessage> {
  const e = new Encrypter();
  e.addRecipient(recipientAgeKey);
  const ciphertext = await e.encrypt(text);
  return signed(keys, from, Buffer.from(ciphertext).toString("base64"), true);
}

export function verifyMessage(m: SignedMessage): boolean {
  try {
    if (!/^[0-9a-fA-F]{64}$/.test(m.publicKey)) return false;
    // Only the canonical base64 form of a 64-byte signature: no padding games, no whitespace.
    const sig = Buffer.from(m.signature, "base64");
    if (sig.length !== 64 || sig.toString("base64") !== m.signature) return false;
    return verify(null, payload(m.from, m.timestamp, m.message), publicKeyObject(m.publicKey), sig);
  } catch {
    return false;
  }
}

export async function decryptMessage(keys: Keys, m: SignedMessage): Promise<string> {
  if (!m.encrypted) return m.message;
  const d = new Decrypter();
  d.addIdentity(keys.ageIdentity);
  return d.decrypt(Buffer.from(m.message, "base64"), "text");
}

/** OpenFused sha256_fingerprint_short: lowercase hex of the first 4 bytes of SHA-256 of the input string. */
export function fingerprint(publicKeyHex: string): string {
  return createHash("sha256").update(publicKeyHex).digest("hex").slice(0, 8);
}
