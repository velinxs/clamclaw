// NVIDIA OpenShell supervisor middleware (HTTP hooks over gRPC). OpenShell hands
// it every POST /submit from the sandbox; it scans the plain mail, then replaces
// the body with signed, age-encrypted envelopes, or denies the request.
// Also generates the default sandbox policy (mailPolicy, policyYaml).

import * as grpc from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { fileURLToPath } from 'node:url';
import { authenticatedCaller, authorized, MIDDLEWARE_AUDIENCE, type ExtensionAuth } from './auth.ts';
import type { Engine } from '../engine.ts';
import { parseBatch, prepareBatch, SUBMISSION_PORT } from '../mail/queue.ts';
import type { Peer } from '../mail/postmaster.ts';
import { type Keys } from '../mail/wire.ts';
import type { Incidents } from '../incidents.ts';

export const MAX_PAYLOAD = 2 * 1024 * 1024;
const CONTRACT = 'openshell.supervisor-middleware.contract';
const HTTP_HOOKS = 'openshell.supervisor-middleware.http-hooks';
const WHOLE_BODY = 'HTTP_BODY_MODE_WHOLE_BODY';
const PHASE = 'SUPERVISOR_MIDDLEWARE_PHASE_PRE_CREDENTIALS';

export const protocol = grpc.loadPackageDefinition(loadSync(fileURLToPath(new URL('../../proto/supervisor_middleware.proto', import.meta.url)), {
  keepCase: true, enums: String, longs: Number,
})) as unknown as { openshell: { middleware: { v1: { SupervisorMiddleware: grpc.ServiceClientConstructor; HttpHooks: grpc.ServiceClientConstructor } } } };

interface Target { scheme: string; host: string; port: number; method: string; path: string; query?: string }
interface Header { name: string; value: string }
interface Preflight {
  request?: { target?: Target; headers?: Header[] };
  phase?: string;
  permitted_body_modes?: string[];
  limits?: { max_whole_body_bytes?: number };
}
interface HookEvent { preflight?: Preflight; begin?: object; whole_body?: { data?: Buffer; trailers?: Header[] }; session_end?: object }
interface Metadata { protocol_version?: { major: number }; supported_capabilities?: string[]; required_capabilities?: string[] }
interface Options { getPeers?: () => Peer[]; sandboxId?: string; engine: Engine; name: string; keys: Keys; peers: Peer[]; archiveSent?: boolean; submissionPort?: number; auth?: ExtensionAuth; log?: (line: string) => void; incidents?: Incidents }

function isSubmission(target: Target | undefined, port: number): boolean {
  return !!target && target.scheme === 'http' && target.host.toLowerCase() === 'host.openshell.internal' && target.port === port && target.method === 'POST' && target.path === '/submit' && !target.query;
}

export function createMailMiddleware(options: Options): grpc.Server {
  const server = new grpc.Server({ 'grpc.max_send_message_length': 3 * 1024 * 1024, 'grpc.max_receive_message_length': 3 * 1024 * 1024 });
  const services = protocol.openshell.middleware.v1;
  server.addService(services.SupervisorMiddleware.service, {
    describe(call: grpc.ServerUnaryCall<{ gateway?: Metadata }, object>, cb: grpc.sendUnaryData<object>) {
      if (options.auth && !authorized(options.auth, call.metadata, 'either', MIDDLEWARE_AUDIENCE)) return cb({ code: grpc.status.UNAUTHENTICATED, message: 'invalid OpenShell credential' });
      const gateway = call.request.gateway;
      const supported = [CONTRACT, HTTP_HOOKS];
      if (gateway?.protocol_version?.major !== 1 || !supported.every(cap => gateway.supported_capabilities?.includes(cap)) || gateway.required_capabilities?.some(cap => !supported.includes(cap))) {
        cb({ code: grpc.status.FAILED_PRECONDITION, message: 'incompatible OpenShell middleware protocol' });
        return;
      }
      cb(null, { name: 'clamclaw', expected_audience: options.auth ? MIDDLEWARE_AUDIENCE : '', service_version: '0.1.0', bindings: [{ operation: 'SUPERVISOR_MIDDLEWARE_OPERATION_HTTP_REQUEST', phase: PHASE, max_payload_bytes: MAX_PAYLOAD }], extension: { protocol_version: { major: 1, minor: 0 }, implementation_name: 'clamclaw', implementation_version: '0.1.0', supported_capabilities: supported, required_capabilities: supported } });
    },
    validateConfig(call: grpc.ServerUnaryCall<{ config?: { fields?: object } }, object>, cb: grpc.sendUnaryData<object>) {
      if (options.auth && !authorized(options.auth, call.metadata, 'gateway', MIDDLEWARE_AUDIENCE)) return cb({ code: grpc.status.UNAUTHENTICATED, message: 'invalid OpenShell credential' });
      const valid = !Object.keys(call.request.config?.fields ?? {}).length;
      cb(null, { valid, reason: valid ? '' : 'clamclaw uses the host peer list; policy config must be empty' });
    },
  });
  server.addService(services.HttpHooks.service, {
    evaluateHttpRequestHook(call: grpc.ServerDuplexStream<HookEvent, object>) {
      const caller = options.auth ? authenticatedCaller(options.auth, call.metadata, MIDDLEWARE_AUDIENCE) : undefined;
      if (options.auth && caller?.kind !== 'supervisor') {
        call.emit('error', Object.assign(new Error('invalid OpenShell credential'), { code: grpc.status.UNAUTHENTICATED }));
        return;
      }
      let state: 'preflight' | 'begin' | 'body' | 'done' = 'preflight';
      let cap = 0;
      const finish = (result: object) => {
        state = 'done';
        if (!call.cancelled && !call.writableEnded) { call.write(result); call.end(); }
      };
      const deny = (code: string) => {
        options.log?.(`clamclaw middleware: blocked (${code})`);
        finish({ deny: { diagnostics: { reason_code: code } } });
      };
      call.on('error', () => { state = 'done'; });
      call.on('data', async (event: HookEvent) => {
        if (state === 'done') return;
        try {
          if (state === 'preflight' && event.preflight) {
            const p = event.preflight;
            if (options.sandboxId && (caller?.kind !== 'supervisor' || caller.sandboxId !== options.sandboxId)) return deny('unauthorized_sandbox');
            if (!isSubmission(p.request?.target, options.submissionPort ?? SUBMISSION_PORT) || p.phase !== PHASE) return deny('unauthorized_submission');
            cap = Math.min(MAX_PAYLOAD, p.limits?.max_whole_body_bytes ?? 0);
            const headers = p.request?.headers ?? [];
            if (!p.permitted_body_modes?.includes(WHOLE_BODY) || !cap || !headers.some(h => h.name.toLowerCase() === 'content-type' && h.value === 'application/json')) return deny('cannot_inspect_mail');
            state = 'begin';
            call.write({ preflight_result: { inspect: { whole_body: { max_body_bytes: cap } } } });
          } else if (state === 'begin' && event.begin) {
            state = 'body';
          } else if (state === 'body' && event.whole_body) {
            state = 'done';
            const data = event.whole_body.data ?? Buffer.alloc(0);
            if (!data.length || data.length > cap || event.whole_body.trailers?.length) return deny('invalid_mail');
            const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
            const batch = parseBatch(JSON.parse(text));
            const peers = options.getPeers?.() ?? options.peers;
            if (batch.to.some(name => !peers.some(peer => peer.name === name && peer.endpoint))) return deny('unknown_recipient');
            const report = await options.engine.scanText(batch.message);
            if (report.verdict !== 'clean') {
              await options.incidents?.record({ source: 'mail_out', via: 'openshell_middleware', report, text: batch.message, claw: options.name, from: options.name, to: batch.to });
              return deny('clamclaw_' + report.verdict);
            }
            const entries = await prepareBatch(batch, options.name, options.keys, peers, options.archiveSent);
            const replacement = Buffer.from(JSON.stringify(entries));
            if (replacement.length > cap) return deny('mail_over_limit');
            options.log?.(`clamclaw middleware: clean, encrypted for ${batch.to.join(', ')}`);
            finish({ whole_body_result: { replacement, header_mutations: [
              { write: { name: 'content-type', value: 'application/json', on_existing: 'EXISTING_HEADER_ACTION_OVERWRITE' } },
              ...['content-md5', 'digest', 'content-digest', 'signature', 'signature-input'].map(name => ({ remove: { name } })),
            ] } });
          } else {
            deny('invalid_hook_sequence');
          }
        } catch { deny('clamclaw_scan_failed'); }
      });
      call.on('end', () => { if (state !== 'done') deny('incomplete_mail'); });
    },
  });
  return server;
}

export async function startMailMiddleware(options: Options, port = 50051) {
  const server = createMailMiddleware(options);
  const credentials = options.auth ? grpc.ServerCredentials.createSsl(null, [{ private_key: options.auth.privateKey, cert_chain: options.auth.certificate }], false) : grpc.ServerCredentials.createInsecure();
  const bound = await new Promise<number>((resolve, reject) => server.bindAsync(`127.0.0.1:${port}`, credentials, (err, actual) => err ? reject(err) : resolve(actual)));
  return { port: bound, close: () => server.forceShutdown() };
}

export function mailPolicy(port = SUBMISSION_PORT) {
  return {
    version: 1,
    filesystem_policy: { include_workdir: true, read_only: ['/bin', '/usr', '/lib', '/proc', '/dev/urandom', '/etc', '/var/log'], read_write: ['/tmp', '/dev/null'] },
    landlock: { compatibility: 'hard_requirement' },
    network_middlewares: { 'clamclaw-mail': { middleware: 'clamclaw', order: 10, on_error: 'fail_closed', endpoints: { include: ['host.openshell.internal'] } } },
    network_policies: { mail: { name: 'Clamclaw mail submission', endpoints: [{ host: 'host.openshell.internal', port, protocol: 'rest', enforcement: 'enforce', rules: [{ allow: { method: 'POST', path: '/submit' } }] }], binaries: [{ path: '/usr/bin/curl' }] } },
  };
}

/** The policy as YAML for OpenShell: block style, short scalar lists in flow
 * style, strings quoted only when YAML would misread them. */
export function policyYaml(port = SUBMISSION_PORT): string {
  const plain = /^[A-Za-z_/][A-Za-z0-9_./-]*$/;
  const scalar = (v: unknown): string => {
    if (typeof v === 'boolean' || typeof v === 'number') return String(v);
    if (v === null || v === undefined) return 'null';
    const s = String(v);
    return plain.test(s) && !['true', 'false', 'null', 'yes', 'no'].includes(s) ? s : JSON.stringify(s);
  };
  const isNode = (x: unknown) => typeof x === 'object' && x !== null;
  const emit = (v: unknown, indent: number): string[] => {
    const pad = '  '.repeat(indent);
    const out: string[] = [];
    if (Array.isArray(v)) {
      for (const x of v) {
        const sub = emit(x, indent + 1);
        if (isNode(x) && sub.length) out.push(`${pad}- ${sub[0].trimStart()}`, ...sub.slice(1));
        else out.push(`${pad}- ${scalar(x)}`);
      }
    } else if (isNode(v)) {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        const flowList = Array.isArray(x) && x.every(i => !isNode(i));
        if (isNode(x) && !flowList && Object.keys(x as object).length) out.push(`${pad}${scalar(k)}:`, ...emit(x, indent + 1));
        else if (Array.isArray(x)) out.push(`${pad}${scalar(k)}: [${x.map(scalar).join(', ')}]`);
        else if (isNode(x)) out.push(`${pad}${scalar(k)}: {}`);
        else out.push(`${pad}${scalar(k)}: ${scalar(x)}`);
      }
    }
    return out;
  };
  return emit(mailPolicy(port), 0).join('\n') + '\n';
}
