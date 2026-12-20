import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { credentials, Metadata, ServerCredentials, type ClientDuplexStream } from '@grpc/grpc-js';
import { Engine } from '../src/engine.ts';
import { RuleSet } from '../src/rules.ts';
import { incidentsFromEnv } from '../src/incidents.ts';
import { generateKeys, loadKeys } from '../src/mail/wire.ts';
import { SUBMISSION_PORT } from '../src/mail/queue.ts';
import { MIDDLEWARE_AUDIENCE } from '../src/openshell/auth.ts';
import { createMailMiddleware, mailPolicy, protocol, startMailMiddleware } from '../src/openshell/middleware.ts';

// Keep any incident log out of the real home directory.
const incidentRoot = mkdtempSync(join(tmpdir(), 'clamclaw-mw-incidents-'));
process.env.CLAMCLAW_INCIDENT_LOG = join(incidentRoot, 'incidents.log');
test.after(() => rmSync(incidentRoot, { recursive: true, force: true }));

const PHASE = 'SUPERVISOR_MIDDLEWARE_PHASE_PRE_CREDENTIALS';
const target = (overrides: Record<string, unknown> = {}) => ({ scheme: 'http', host: 'host.openshell.internal', port: SUBMISSION_PORT, method: 'POST', path: '/submit', ...overrides });
const preflight = (overrides: Record<string, unknown> = {}) => ({
  phase: PHASE,
  request: { target: target(), headers: [{ name: 'content-type', value: 'application/json' }] },
  permitted_body_modes: ['HTTP_BODY_MODE_WHOLE_BODY'], limits: { max_whole_body_bytes: 4096 },
  ...overrides,
});
const mail = (to: unknown = ['bob'], message: unknown = 'Weekly report is ready.') => Buffer.from(JSON.stringify({ to, message }));

type Body = { data?: Buffer; trailers?: { name: string; value: string }[] };

/** Drive one hook stream: preflight, then begin and the given body if the middleware asks to inspect. */
function evaluate(client: any, pre: object, body: Body = { data: mail() }, metadata = new Metadata()): Promise<any> {
  return new Promise((resolve, reject) => {
    const call = client.evaluateHttpRequestHook(metadata) as ClientDuplexStream<object, any>;
    call.on('error', reject);
    call.on('data', result => {
      if (result.preflight_result) {
        call.write({ begin: {} });
        call.write({ whole_body: body });
        call.end();
      } else { resolve(result); call.end(); }
    });
    call.write({ preflight: pre });
  });
}

const reason = (result: any) => result.deny?.diagnostics?.reason_code;

async function fixture(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'clamclaw-mw-refuse-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await generateKeys(join(root, 'alice'));
  await generateKeys(join(root, 'bob'));
  const keys = await loadKeys(join(root, 'alice'));
  const bob = await loadKeys(join(root, 'bob'));
  return {
    root,
    options: {
      name: 'alice', keys,
      peers: [{ name: 'bob', publicKey: bob.publicKey, encryptionKey: bob.encryptionKey, endpoint: 'https://bob.example' }],
      engine: new Engine({ rules: RuleSet.defaultRules() }),
      incidents: incidentsFromEnv(root, () => {}),
    },
  };
}

function connect(t: test.TestContext, port: number) {
  const client = new protocol.openshell.middleware.v1.HttpHooks(`127.0.0.1:${port}`, credentials.createInsecure());
  t.after(() => client.close());
  return client;
}

test('mailPolicy allows only POST /submit to the OpenShell host through the clamclaw middleware', () => {
  for (const [policy, port] of [[mailPolicy(), SUBMISSION_PORT], [mailPolicy(9123), 9123]] as const) {
    assert.equal(policy.landlock.compatibility, 'hard_requirement');
    assert.deepEqual(Object.keys(policy.network_policies), ['mail']);
    const { endpoints, binaries } = policy.network_policies.mail;
    assert.equal(endpoints.length, 1);
    assert.deepEqual(endpoints[0], { host: 'host.openshell.internal', port, protocol: 'rest', enforcement: 'enforce', rules: [{ allow: { method: 'POST', path: '/submit' } }] });
    assert.deepEqual(binaries, [{ path: '/usr/bin/curl' }]);
    const middlewares = Object.values(policy.network_middlewares);
    assert.equal(middlewares.length, 1);
    assert.equal(middlewares[0].middleware, 'clamclaw');
    assert.equal(middlewares[0].on_error, 'fail_closed');
    assert.deepEqual(middlewares[0].endpoints.include, ['host.openshell.internal']);
  }
});

test('OpenShell middleware refuses anything but a well-formed POST /submit preflight', async t => {
  const { options } = await fixture(t);
  const server = await startMailMiddleware(options, 0);
  t.after(server.close);
  const client = connect(t, server.port);

  // Sanity: the baseline request is accepted and replaced.
  assert.ok((await evaluate(client, preflight())).whole_body_result);

  const wrongTargets: Record<string, unknown>[] = [
    { host: 'evil.example' },
    { host: 'host.openshell.internal.evil.example' },
    { path: '/submit/' },
    { path: '/inbox' },
    { method: 'GET' },
    { method: 'PUT' },
    { scheme: 'https' },
    { port: SUBMISSION_PORT + 1 },
    { query: 'to=mallory' },
  ];
  for (const overrides of wrongTargets) {
    const result = await evaluate(client, preflight({ request: { target: target(overrides), headers: [{ name: 'content-type', value: 'application/json' }] } }));
    assert.equal(reason(result), 'unauthorized_submission', JSON.stringify(overrides));
  }
  assert.equal(reason(await evaluate(client, preflight({ request: { headers: [{ name: 'content-type', value: 'application/json' }] } }))), 'unauthorized_submission');
  assert.equal(reason(await evaluate(client, preflight({ phase: 'SUPERVISOR_MIDDLEWARE_PHASE_POST_CREDENTIALS' }))), 'unauthorized_submission');
  assert.equal(reason(await evaluate(client, preflight({ phase: undefined }))), 'unauthorized_submission');

  // Without a JSON content type or a body limit the mail cannot be inspected.
  assert.equal(reason(await evaluate(client, preflight({ request: { target: target(), headers: [] } }))), 'cannot_inspect_mail');
  assert.equal(reason(await evaluate(client, preflight({ limits: { max_whole_body_bytes: 0 } }))), 'cannot_inspect_mail');
});

test('OpenShell middleware honors a custom submission port', async t => {
  const { options } = await fixture(t);
  const server = await startMailMiddleware({ ...options, submissionPort: 9123 }, 0);
  t.after(server.close);
  const client = connect(t, server.port);
  assert.ok((await evaluate(client, preflight({ request: { target: target({ port: 9123 }), headers: [{ name: 'content-type', value: 'application/json' }] } }))).whole_body_result);
  assert.equal(reason(await evaluate(client, preflight())), 'unauthorized_submission');
});

test('OpenShell middleware refuses malformed mail bodies', async t => {
  const { options } = await fixture(t);
  const server = await startMailMiddleware(options, 0);
  t.after(server.close);
  const client = connect(t, server.port);
  const pre = preflight({ limits: { max_whole_body_bytes: 1024 } });

  const exact = mail(['bob'], 'x');
  const padded = mail(['bob'], 'x'.repeat(1024 - exact.length + 1));
  assert.equal(padded.length, 1024);
  // A body of exactly the cap passes the size check; its ciphertext replacement
  // then no longer fits the same cap, which is refused separately.
  assert.equal(reason(await evaluate(client, pre, { data: padded })), 'mail_over_limit');
  assert.equal(reason(await evaluate(client, pre, { data: mail(['bob'], 'x'.repeat(1024 - exact.length + 2)) })), 'invalid_mail');
  assert.equal(reason(await evaluate(client, pre, { data: Buffer.alloc(0) })), 'invalid_mail');
  assert.equal(reason(await evaluate(client, pre, {})), 'invalid_mail');
  assert.equal(reason(await evaluate(client, pre, { data: mail(), trailers: [{ name: 'x-extra', value: '1' }] })), 'invalid_mail');

  // Bodies that are not a valid submission are denied; the middleware reports
  // them under its catch-all reason code.
  const malformed = [
    Buffer.from('{nope'),
    Buffer.from([0xff, 0xfe, 0x7b, 0x7d]),
    Buffer.from('null'),
    Buffer.from('[]'),
    mail([], 'hi'),
    mail('bob', 'hi'),
    mail(['bob'], ''),
    mail(['bob'], '   '),
    mail(['bob'], 'a\0b'),
    mail(['bob'], 42),
    mail(['../bob'], 'hi'),
    mail(Array.from({ length: 17 }, (_, i) => `p${i}`), 'hi'),
  ];
  for (const data of malformed) {
    const result = await evaluate(client, pre, { data });
    assert.equal(reason(result), 'clamclaw_scan_failed', data.toString('latin1'));
    assert.equal(result.whole_body_result, undefined);
  }
});

test('OpenShell middleware binds submissions to its sandbox', async t => {
  const { options } = await fixture(t);

  // Without an authenticated caller, a sandbox-bound middleware refuses all mail.
  const open = await startMailMiddleware({ ...options, sandboxId: 'sandbox-1' }, 0);
  t.after(open.close);
  assert.equal(reason(await evaluate(connect(t, open.port), preflight())), 'unauthorized_sandbox');

  // With gateway JWT auth, only the supervisor of the bound sandbox may submit.
  // startMailMiddleware always serves TLS when auth is set; bind the same
  // server insecurely here so the test needs no certificates. Bearer tokens
  // are passed as per-call metadata.
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const auth = { publicKey, gatewayId: 'test', certificate: Buffer.alloc(0), privateKey: Buffer.alloc(0) };
  const jwt = (claims: Record<string, unknown>) => {
    const h = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'openshell-ext+jwt' })).toString('base64url');
    const b = Buffer.from(JSON.stringify({ iss: 'openshell-gateway:test', aud: MIDDLEWARE_AUDIENCE, exp: Math.floor(Date.now() / 1000) + 60, ...claims })).toString('base64url');
    const metadata = new Metadata();
    metadata.set('authorization', `Bearer ${h}.${b}.${sign(null, Buffer.from(`${h}.${b}`), privateKey).toString('base64url')}`);
    return metadata;
  };
  const server = createMailMiddleware({ ...options, sandboxId: 'sandbox-1', auth });
  const port = await new Promise<number>((resolve, reject) => server.bindAsync('127.0.0.1:0', ServerCredentials.createInsecure(), (err, actual) => err ? reject(err) : resolve(actual)));
  t.after(() => server.forceShutdown());
  const client = connect(t, port);

  assert.ok((await evaluate(client, preflight(), { data: mail() }, jwt({ caller_kind: 'supervisor', sandbox_id: 'sandbox-1' }))).whole_body_result);
  assert.equal(reason(await evaluate(client, preflight(), { data: mail() }, jwt({ caller_kind: 'supervisor', sandbox_id: 'sandbox-2' }))), 'unauthorized_sandbox');
  // The sandbox check runs before target checks, so a foreign sandbox learns nothing more.
  assert.equal(reason(await evaluate(client, preflight({ phase: 'other' }), { data: mail() }, jwt({ caller_kind: 'supervisor', sandbox_id: 'sandbox-2' }))), 'unauthorized_sandbox');
  // Gateway credentials and missing credentials are not supervisors and are rejected outright.
  await assert.rejects(evaluate(client, preflight(), { data: mail() }, jwt({ caller_kind: 'gateway' })), /invalid OpenShell credential/);
  await assert.rejects(evaluate(client, preflight(), { data: mail() }), /invalid OpenShell credential/);
});
