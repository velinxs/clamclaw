import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addressCard, endpoint, fetchCard, validateCard } from '../src/mail/config.ts';
import { generateKeys, loadKeys } from '../src/mail/wire.ts';

test('endpoint accepts plain HTTP(S) origins', () => {
  for (const [input, origin] of [
    ['http://bob.example', 'http://bob.example'],
    ['https://bob.example/', 'https://bob.example'],
    ['http://bob.example:8080', 'http://bob.example:8080'],
    ['https://bob.example:8443/', 'https://bob.example:8443'],
    ['http://127.0.0.1:4100/', 'http://127.0.0.1:4100'],
    ['HTTPS://Bob.Example/', 'https://bob.example'],
  ]) assert.equal(endpoint(input).origin, origin, input);
});

test('endpoint rejects anything that is not a bare origin', () => {
  for (const input of [
    'http://bob.example/inbox',
    'http://bob.example/inbox/',
    'http://bob.example//',
    'http://bob.example/?to=mallory',
    'http://bob.example/#frag',
    'http://user@bob.example/',
    'http://user:pw@bob.example/',
    'http://:pw@bob.example/',
    'ftp://bob.example/',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'ws://bob.example/',
    'http://*.example/',
    'http://bob*.example/',
  ]) assert.throws(() => endpoint(input), input);
  assert.throws(() => endpoint('not a url'));
  assert.throws(() => endpoint(''));
});

test('peer cards bind their signed public URL to the origin they are fetched from', async t => {
  const root = mkdtempSync(join(tmpdir(), 'clamclaw-card-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await generateKeys(root);
  const keys = await loadKeys(root);

  let served: unknown;
  const server = createServer((req, res) => {
    if (req.url !== '/config') { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(served));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const { port } = server.address() as { port: number };
  const url = `http://127.0.0.1:${port}`;

  // A card signed for this origin, or with no public URL, is accepted.
  served = addressCard('bob', keys, url);
  assert.equal((await fetchCard(url)).publicUrl, url);
  assert.equal((await fetchCard(`${url}/`)).name, 'bob');
  served = addressCard('bob', keys);
  assert.equal((await fetchCard(url)).publicUrl, undefined);

  // A validly signed card for another origin is refused when served from here.
  served = addressCard('bob', keys, 'https://bob.example');
  assert.equal(validateCard(served).publicUrl, 'https://bob.example');
  await assert.rejects(fetchCard(url), /invalid peer card origin/);
  served = addressCard('bob', keys, `http://127.0.0.1:${port + 1}`);
  await assert.rejects(fetchCard(url), /invalid peer card origin/);

  // Rewriting the public URL after signing breaks the signature.
  served = { ...addressCard('bob', keys, 'https://bob.example'), publicUrl: url };
  assert.throws(() => validateCard(served), /invalid peer card signature/);
  await assert.rejects(fetchCard(url), /invalid peer card signature/);

  // A signed public URL that is not a bare origin is not a valid card.
  served = addressCard('bob', keys, `${url}/inbox`);
  assert.throws(() => validateCard(served));
  await assert.rejects(fetchCard(url));
});
