import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Engine } from '../src/engine.ts';
import { RuleSet } from '../src/rules.ts';
import { initMail, addPeer, readConfig, fetchCard, addressCard } from '../src/mail/config.ts';
import { loadKeys, decryptMessage, signAndEncrypt, messageId, refreshMessage } from '../src/mail/wire.ts';
import { startPostmaster } from '../src/mail/postmaster.ts';
import { createQueueWorker, enqueue, listQueue, prepareBatch, type DeliveryReceipt, type QueuedMail } from '../src/mail/queue.ts';

const engine = () => new Engine({ rules: RuleSet.defaultRules() });

test('fan-out, offline queue and restart, recipient isolation, and concurrent many-to-one', async t => {
  const root = mkdtempSync(join(tmpdir(), 'clamclaw-queue-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = (name: string) => join(root, name, 'store');
  const ws = (name: string) => join(root, name, 'workspace');
  const alice = await initMail(store('alice'), 'alice', ws('alice'), true);
  const bob = await initMail(store('bob'), 'bob', ws('bob'));
  const carol = await initMail(store('carol'), 'carol', ws('carol'));
  const opts = (name: string, port = 0) => ({ name, storeDir: store(name), workspaceDir: ws(name), port, bind: '127.0.0.1', engine: engine(), peers: [{ ...alice, trusted: true }] });
  const b = await startPostmaster(opts('bob'));
  let c = await startPostmaster(opts('carol'));
  t.after(() => Promise.all([b.close(), c.close()]));
  const bUrl = `http://127.0.0.1:${b.port}`;
  const cUrl = `http://127.0.0.1:${c.port}`;
  assert.equal((await fetchCard(bUrl)).fingerprint, bob.fingerprint);
  assert.equal(addressCard("bob", await loadKeys(store("bob")), bUrl).publicUrl, bUrl);
  await assert.rejects(addPeer(store('alice'), bUrl, carol.fingerprint), /fingerprint mismatch/);
  await addPeer(store('alice'), bUrl, bob.fingerprint, true);
  await addPeer(store('alice'), cUrl, carol.fingerprint, true);
  const config = readConfig(store('alice'));
  const keys = await loadKeys(store('alice'));
  const bobKeys = await loadKeys(store('bob'));
  const carolKeys = await loadKeys(store('carol'));
  const port = c.port;
  await c.close();
  const entries = await prepareBatch({ to: ['bob', 'carol'], message: 'Team meeting at noon.' }, config.name, keys, config.peers, config.archiveSent);
  assert.notEqual(entries[0].envelope.message, entries[1].envelope.message);
  await assert.rejects(decryptMessage(keys, entries[0].envelope));
  await assert.rejects(decryptMessage(carolKeys, entries[0].envelope));
  assert.equal(await decryptMessage(bobKeys, entries[0].envelope), 'Team meeting at noon.');
  enqueue(store('alice'), entries, config.name, keys, config.peers);
  const worker = createQueueWorker(store('alice'), keys, () => {});
  await worker.flush(true);
  assert.equal(b.status().inbox, 1);
  assert.equal(listQueue(store('alice'), 'pending').length, 1);
  assert.equal(listQueue(store('alice'), 'sent').length, 1);
  const sent = listQueue(store('alice'), 'sent')[0].data as DeliveryReceipt;
  assert.equal(await decryptMessage(keys, sent.archive!), 'Team meeting at noon.');
  const pending = listQueue(store('alice'), 'pending')[0].data as QueuedMail;
  assert.equal(pending.peer, 'carol');
  assert.equal(pending.attempts, 1);
  // Restart both machines and make a fresh worker deliver the stored ciphertext.
  c = await startPostmaster(opts('carol', port));
  const resumed = createQueueWorker(store('alice'), keys, () => {});
  await resumed.flush(true);
  assert.equal(c.status().inbox, 1);
  assert.equal(listQueue(store('alice'), 'pending').length, 0);
  assert.equal(listQueue(store('alice'), 'sent').length, 2);
  // Replaying an already accepted, re-signed packet never writes another mail.
  const replay = await fetch(`${bUrl}/inbox`, { method: 'POST', body: JSON.stringify(refreshMessage(keys, entries[0].envelope)) });
  assert.equal(replay.status, 409);
  assert.equal((await replay.json()).id, messageId(entries[0].envelope));
  await assert.rejects(prepareBatch({ to: ['bob', 'missing'], message: 'hello' }, config.name, keys, config.peers), /unknown recipient/);

  // Simulate losing an acknowledgement: receiver accepted the envelope,
  // but its sender still has a pending copy. Retry recognizes the same ID.
  const lost = await prepareBatch({ to: ['bob'], message: 'Acknowledgement test.' }, config.name, keys, config.peers);
  enqueue(store('alice'), lost, config.name, keys, config.peers);
  assert.equal((await fetch(`${bUrl}/inbox`, { method: 'POST', body: JSON.stringify(lost[0].envelope) })).status, 201);
  await resumed.flush(true);
  assert.equal(listQueue(store('alice'), 'pending').length, 0);
  assert.equal(b.status().inbox, 2);

  // Concurrent deliveries from the same identity were previously overwriting
  // files with matching millisecond timestamps. Every signed envelope survives.
  const messages = await Promise.all(Array.from({ length: 40 }, (_, i) => signAndEncrypt(keys, 'alice', `Concurrent note ${i}`, bob.encryptionKey)));
  const delivered = await Promise.all(messages.map(m => fetch(`${bUrl}/inbox`, { method: 'POST', body: JSON.stringify(m) })));
  assert.ok(delivered.every(r => r.status === 201));
  assert.equal(b.status().inbox, 42);
  const stored = readdirSync(join(ws('bob'), 'inbox')).map(f => readFileSync(join(ws('bob'), 'inbox', f), 'utf8'));
  for (let i = 0; i < 40; i++) assert.ok(stored.some(text => text.endsWith(`Concurrent note ${i}\n`)), `missing ${i}`);
});

test('store cannot overlap the agent workspace', async t => {
  const root = mkdtempSync(join(tmpdir(), 'clamclaw-overlap-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await assert.rejects(initMail(join(root, 'keys'), 'alice', root), /outside the agent workspace/);
});

test('many independent senders deliver concurrently with no loss', async t => {
  const root = mkdtempSync(join(tmpdir(), 'clamclaw-many-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const receiverStore = join(root, 'recipient');
  const receiver = await initMail(receiverStore, 'recipient', join(root, 'workspace'));
  const senders = await Promise.all(Array.from({ length: 8 }, async (_, i) => {
    const name = `sender-${i}`;
    const store = join(root, name);
    const card = await initMail(store, name, join(root, `${name}-workspace`));
    return { card, keys: await loadKeys(store) };
  }));
  const pm = await startPostmaster({ name: 'recipient', storeDir: receiverStore, workspaceDir: join(root, 'workspace'), port: 0, bind: '127.0.0.1', engine: engine(), peers: senders.map(sender => ({ ...sender.card, trusted: true })) });
  t.after(pm.close);
  const messages = await Promise.all(senders.flatMap(({ card, keys }) => Array.from({ length: 6 }, (_, i) => signAndEncrypt(keys, card.name, `Note from ${card.name} number ${i}`, receiver.encryptionKey))));
  const responses = await Promise.all(messages.map(message => fetch(`http://127.0.0.1:${pm.port}/inbox`, { method: 'POST', body: JSON.stringify(message) })));
  assert.ok(responses.every(response => response.status === 201));
  assert.equal(pm.status().inbox, 48);
});

test('untrusted mail fails closed without classifier and known-only mode rejects strangers', async t => {
  const root = mkdtempSync(join(tmpdir(), 'clamclaw-unknown-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const stranger = await initMail(join(root, 'sender'), 'stranger', join(root, 'sender-ws'));
  const keys = await loadKeys(join(root, 'sender'));
  for (const knownOnly of [false, true]) {
    const store = join(root, String(knownOnly));
    const workspace = join(root, `${knownOnly}-ws`);
    const receiver = await initMail(store, 'receiver', workspace, false, knownOnly);
    const pm = await startPostmaster({ name: 'receiver', storeDir: store, workspaceDir: workspace, port: 0, bind: '127.0.0.1', getPolicy: () => ({ knownOnly, keepQuarantined: true }), peers: [], engine: engine() });
    try {
      const envelope = await signAndEncrypt(keys, stranger.name, 'Ordinary meeting reminder.', receiver.encryptionKey);
      const response = await fetch(`http://127.0.0.1:${pm.port}/inbox`, { method: 'POST', body: JSON.stringify(envelope) });
      assert.equal(response.status, knownOnly ? 403 : 201);
      assert.equal(pm.status().inbox, 0);
      assert.equal(pm.status().quarantined, knownOnly ? 0 : 1);
    } finally { await pm.close(); }
  }
});
