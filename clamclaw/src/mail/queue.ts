// Local mail submission (127.0.0.1:8444) and the durable outbox: one encrypted
// envelope per recipient, retried with backoff until the peer accepts it.

import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { readJsonLimited } from './http.ts';
import { endpoint, readConfig } from './config.ts';
import { publishFile } from './storage.ts';
import { messageId, refreshMessage, signAndEncrypt, verifyMessage, type Keys, type SignedMessage } from './wire.ts';
import type { Peer } from './postmaster.ts';

export const SUBMISSION_PORT = 8444;
import { MAX_TEXT_BYTES, MAX_RECIPIENTS } from "./sandbox-send.ts";
export type Batch = { to: string[]; message: string };
export type QueuedMail = { peer: string; envelope: SignedMessage; attempts: number; nextAttempt: number; archive?: SignedMessage; lastError?: string };
export type DeliveryReceipt = { id: string; peer: string; status: 'accepted' | 'failed'; timestamp: string; attempts: number; archive?: SignedMessage; envelope?: SignedMessage; error?: string };
const validName = /^[A-Za-z0-9._-]{1,64}$/;

export function parseBatch(value: unknown): Batch {
  if (!value || typeof value !== 'object') throw new Error('invalid mail submission');
  const { to, message } = value as Partial<Batch>;
  if (!Array.isArray(to) || !to.length || to.length > MAX_RECIPIENTS || to.some(name => typeof name !== 'string' || !validName.test(name))) throw new Error('specify 1–16 peer names');
  if (typeof message !== 'string' || !message.trim() || message.includes('\0') || Buffer.byteLength(message) > MAX_TEXT_BYTES) throw new Error('invalid mail body (limit 32 KiB)');
  return { to: [...new Set(to)], message };
}

export async function prepareBatch(batch: Batch, name: string, keys: Keys, peers: Peer[], archiveSent = false): Promise<QueuedMail[]> {
  const recipients = batch.to.map(to => peers.find(peer => peer.name === to && peer.endpoint));
  if (recipients.some(peer => !peer)) throw new Error('unknown recipient');
  const archive = archiveSent ? await signAndEncrypt(keys, name, batch.message, keys.encryptionKey) : undefined;
  return Promise.all(recipients.map(async peer => ({ peer: peer!.name, envelope: await signAndEncrypt(keys, name, batch.message, peer!.encryptionKey), attempts: 0, nextAttempt: 0, archive })));
}

function folders(store: string) {
  const base = join(store, 'outbox');
  const dirs = { pending: join(base, 'pending'), sent: join(base, 'sent'), failed: join(base, 'failed') };
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dirs;
}

function validateEntry(entry: QueuedMail, name: string, keys: Keys, peers: Peer[]) {
  const peer = peers.find(p => p.name === entry.peer && p.endpoint);
  if (!peer || !entry.envelope?.encrypted || entry.envelope.from !== name || entry.envelope.publicKey !== keys.publicKey || entry.envelope.encryptionKey !== keys.encryptionKey || entry.envelope.recipient !== peer.encryptionKey || !verifyMessage(entry.envelope)) throw new Error('invalid or unauthorized queued mail');
  if (entry.archive && (!entry.archive.encrypted || entry.archive.publicKey !== keys.publicKey || entry.archive.recipient !== keys.encryptionKey || !verifyMessage(entry.archive))) throw new Error('invalid sent archive');
  return peer;
}

export function enqueue(store: string, entries: QueuedMail[], name: string, keys: Keys, peers: Peer[]) {
  if (!Array.isArray(entries) || !entries.length || entries.length > MAX_RECIPIENTS) throw new Error('invalid queued batch');
  for (const entry of entries) validateEntry(entry, name, keys, peers);
  const dirs = folders(store);
  if (readdirSync(dirs.pending).length + entries.length > 1000) throw new Error('outbox full');
  return entries.map(entry => {
    const id = messageId(entry.envelope);
    const file = `${id}.json`;
    if (!Object.values(dirs).some(dir => existsSync(join(dir, file)))) publishFile(dirs.pending, file, JSON.stringify({ ...entry, attempts: 0, nextAttempt: 0 }));
    return { id, to: entry.peer };
  });
}

export function listQueue(store: string, status: 'pending' | 'sent' | 'failed') {
  const dir = folders(store)[status];
  return readdirSync(dir).filter(f => /^[0-9a-f]{64}\.json$/.test(f)).map(file => ({ file, data: JSON.parse(readFileSync(join(dir, file), 'utf8')) as QueuedMail | DeliveryReceipt }));
}

export function createQueueWorker(store: string, keys: Keys, log: (line: string) => void = console.log) {
  let running: Promise<void> | undefined;
  let stopped = false;
  const flush = (force = false) => {
    if (stopped) return Promise.resolve();
    if (running) return running;
    running = run(force).finally(() => { running = undefined; });
    return running;
  };
  async function run(force: boolean) {
    const dirs = folders(store);
    const pending = listQueue(store, 'pending').filter(({ data }) => force || (data as QueuedMail).nextAttempt <= Date.now());
    const deliver = async ({ file, data }: typeof pending[number]) => {
      const entry = data as QueuedMail;
      const id = messageId(entry.envelope);
      if (existsSync(join(dirs.sent, file)) || existsSync(join(dirs.failed, file))) { unlinkSync(join(dirs.pending, file)); return; }
      let status: DeliveryReceipt['status'] | undefined;
      let error: string | undefined;
      try {
        const config = readConfig(store);
        const peer = validateEntry(entry, config.name, keys, config.peers);
        const envelope = refreshMessage(keys, entry.envelope);
        const response = await fetch(new URL('/inbox', endpoint(peer.endpoint!)), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(envelope), redirect: 'error', signal: AbortSignal.timeout(10_000) });
        if (response.status === 201 || response.status === 409) {
          const ack = await readJsonLimited(response) as { id?: string; error?: string };
          if (ack.id === id && (response.status === 201 || ack.error === 'replay')) status = 'accepted';
          else error = 'invalid delivery acknowledgement';
        } else {
          await response.body?.cancel();
          error = `HTTP ${response.status}`;
          if ([400, 401, 403, 404, 413, 422].includes(response.status)) status = 'failed';
        }
      } catch (e) {
        error = (e as Error).message;
        if (error === 'invalid or unauthorized queued mail') status = 'failed';
      }
      const attempts = entry.attempts + 1;
      if (status) {
        const receipt: DeliveryReceipt = { id, peer: entry.peer, status, timestamp: new Date().toISOString(), attempts, archive: entry.archive, envelope: status === "failed" ? entry.envelope : undefined, error };
        publishFile(status === 'accepted' ? dirs.sent : dirs.failed, file, JSON.stringify(receipt));
        unlinkSync(join(dirs.pending, file));
        log(`clamclaw mail ${id.slice(0, 12)} ${status} for ${entry.peer}`);
      } else {
        publishFile(dirs.pending, file, JSON.stringify({ ...entry, attempts, nextAttempt: Date.now() + Math.min(60_000, 1000 * 2 ** Math.min(attempts, 6)), lastError: error }));
        log(`clamclaw mail ${id.slice(0, 12)} pending for ${entry.peer}`);
      }
    };
    for (let i = 0; i < pending.length && !stopped; i += 4) {
      const results = await Promise.allSettled(pending.slice(i, i + 4).map(deliver));
      for (const result of results) if (result.status === "rejected") log(`clamclaw queue: ${String(result.reason)}`);
    }
  }
  return { flush, close: async () => { stopped = true; await running; } };
}

export async function startSubmission(store: string, keys: Keys, port = SUBMISSION_PORT, log = console.log) {
  const worker = createQueueWorker(store, keys, log);
  const run = () => worker.flush().catch(error => log(`clamclaw queue: ${(error as Error).message}`));
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5000 }, async (req, res) => {
    const reply = (code: number, value: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (req.method !== 'POST') return reply(404, { error: 'not found' });
    if (req.url === '/sync') { void worker.flush(true).catch(error => log(String(error))); return reply(202, { status: 'sync scheduled' }); }
    if (req.url !== '/submit') return reply(404, { error: 'not found' });
    try {
      const chunks: Buffer[] = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 8 * 1024 * 1024) return reply(413, { error: 'batch too large' }); chunks.push(chunk); }
      const entries = JSON.parse(Buffer.concat(chunks).toString('utf8')) as QueuedMail[];
      const config = readConfig(store);
      const ids = enqueue(store, entries, config.name, keys, config.peers);
      reply(202, { status: 'queued', messages: ids });
      void run();
    } catch { reply(400, { error: 'invalid or unauthorized submission' }); }
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); }); });
  const timer = setInterval(run, 2000);
  void run();
  return { port: (server.address() as import('node:net').AddressInfo).port, close: async () => { clearInterval(timer); await new Promise<void>(resolve => server.close(() => resolve())); await worker.close(); } };
}
