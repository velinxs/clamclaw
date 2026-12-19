import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sign } from "node:crypto";
import { decryptMessage, fingerprint, generateKeys, loadKeys, signAndEncrypt, signMessage, verifyMessage, signaturePayload } from "../src/mail/wire.ts";

const store = () => mkdtempSync(join(tmpdir(), "clamclaw-keys-"));

test("keys use the OpenFused .keys layout", async () => {
  const dir = store();
  const k = await generateKeys(dir);
  assert.match(readFileSync(join(dir, ".keys/public.key"), "utf8").trim(), /^[0-9a-f]{64}$/);
  assert.match(readFileSync(join(dir, ".keys/private.key"), "utf8").trim(), /^[0-9a-f]{64}$/);
  assert.match(readFileSync(join(dir, ".keys/age.key"), "utf8").trim(), /^AGE-SECRET-KEY-1/);
  assert.match(readFileSync(join(dir, ".keys/age.pub"), "utf8").trim(), /^age1[0-9a-z]{58}$/);
  assert.equal(statSync(join(dir, ".keys/private.key")).mode & 0o777, 0o600);
  assert.equal(statSync(join(dir, ".keys/age.key")).mode & 0o777, 0o600);
  assert.equal(k.publicKey, readFileSync(join(dir, ".keys/public.key"), "utf8").trim());
});

test("sign and verify round trip; tampering fails", async () => {
  const dir = store();
  await generateKeys(dir);
  const keys = await loadKeys(dir);
  const m = signMessage(keys, "alice", "weekly notes attached");
  assert.equal(verifyMessage(m), true);
  assert.equal(verifyMessage({ ...m, message: "weekly notes attached!" }), false);
  assert.equal(verifyMessage({ ...m, from: "mallory" }), false);
  assert.equal(verifyMessage({ ...m, timestamp: new Date(0).toISOString() }), false);
  assert.equal(m.encrypted, false);
});

test("encrypt-then-sign round trip; signature covers the ciphertext", async () => {
  const aliceDir = store();
  const bobDir = store();
  await generateKeys(aliceDir);
  const bob = await generateKeys(bobDir);
  const alice = await loadKeys(aliceDir);
  const m = await signAndEncrypt(alice, "alice", "the secret plan", bob.encryptionKey);
  assert.equal(m.encrypted, true);
  assert.ok(!m.message.includes("secret"));
  assert.equal(Buffer.from(m.message, "base64").subarray(0, 21).toString(), "age-encryption.org/v1");
  assert.equal(verifyMessage(m), true);
  assert.equal(m.encryptionKey, alice.encryptionKey);
  assert.equal(await decryptMessage(await loadKeys(bobDir), m), "the secret plan");
  const flipped = Buffer.from(m.message, "base64");
  flipped[flipped.length - 1] ^= 1;
  assert.equal(verifyMessage({ ...m, message: flipped.toString("base64") }), false);
  assert.equal(verifyMessage({ ...m, encrypted: false }), false);
  assert.equal(verifyMessage({ ...m, recipient: alice.encryptionKey }), false);
  assert.equal(verifyMessage({ ...m, encryptionKey: bob.encryptionKey }), false);
  // Even a sender who can sign a corrupted age payload cannot make it decrypt.
  const corrupt = { ...m, message: flipped.toString("base64") };
  corrupt.signature = sign(null, signaturePayload(corrupt), alice.signing).toString("base64");
  assert.equal(verifyMessage(corrupt), true);
  await assert.rejects(decryptMessage(await loadKeys(bobDir), corrupt));
});

test("fingerprint matches OpenFused sha256_fingerprint_short", () => {
  // sha256("abc") = ba7816bf...
  assert.equal(fingerprint("abc"), "ba7816bf");
});
