// `clamclaw mail ...`: mailbox setup, peers, sending, inbox, and running the
// mail server (serve) or the OpenShell middleware (middleware).

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { sandboxSend, readMailText, recipients } from './sandbox-send.ts';
import { engineFor } from '../engine.ts';
import { addPeer, addressCard, defaultStore, endpoint, fetchCard, initMail, mailPolicy, readConfig, removePeer, updatePolicy } from './config.ts';
import { startPostmaster } from './postmaster.ts';
import { decryptMessage, loadKeys } from './wire.ts';
import { extensionAuth } from '../openshell/auth.ts';
import { policyYaml, startMailMiddleware } from '../openshell/middleware.ts';
import { ldapCardValue, syncDirectory } from './directory.ts';
import { enqueue, listQueue, prepareBatch, startSubmission, type DeliveryReceipt, type QueuedMail } from './queue.ts';
import { incidentsFromEnv } from '../incidents.ts';

const HELP = `clamclaw mail init <name> [--archive-sent] [--url <public-url>] [policy flags]
clamclaw mail settings [policy flags]        show or change the policy
  policy flags: --known-only (default) | --allow-unknown
                --discard-quarantined (default) | --keep-quarantined
clamclaw mail card [--url https://your-mailbox.example] [--ldap]
clamclaw mail peer add <url> --fingerprint <fingerprint> [--trust]
clamclaw mail peer list | remove <name>
clamclaw mail send <peer[,peer...]> [file|-]
clamclaw mail inbox [file] | outbox | sent [message-id] | sync
clamclaw mail serve | middleware [--sandbox-id <id>] [--model accurate|fast] | policy
clamclaw mail directory sync --ldap-uri <ldap(s)://server> --ldap-base-dn <base DN>
  [--ldap-bind-dn <DN> --ldap-password-file <file> | --ldap-anonymous]
All host commands accept --store <directory>.`;

/** Turns a pair of opposite flags into one answer: true if the first was given,
 * false if the second was, undefined if neither. Both together is an error. */
function choose(yes: boolean | undefined, no: boolean | undefined, names: string): boolean | undefined {
  if (yes && no) throw new Error(`${names} cannot be used together`);
  return yes ? true : no ? false : undefined;
}

export async function mail(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    store: { type: 'string', default: defaultStore() }, workspace: { type: 'string', default: join(homedir(), '.openclaw', 'workspace') },
    fingerprint: { type: 'string' }, port: { type: 'string', default: '8443' }, bind: { type: 'string', default: '127.0.0.1' },
    'middleware-port': { type: 'string', default: '50051' }, sandbox: { type: 'boolean', default: false }, model: { type: 'string', default: 'accurate' },
    'archive-sent': { type: 'boolean', default: false }, 'known-only': { type: 'boolean' }, 'allow-unknown': { type: 'boolean' }, 'keep-quarantined': { type: 'boolean' }, 'discard-quarantined': { type: 'boolean' }, trust: { type: 'boolean', default: false }, url: { type: 'string' }, help: { type: 'boolean' }, 'insecure-local': { type: 'boolean' }, 'tls-cert': { type: 'string' }, 'tls-key': { type: 'string' }, 'gateway-public-key': { type: 'string' }, 'gateway-id': { type: 'string' }, 'sandbox-id': { type: 'string' },
    ldap: { type: 'boolean' }, 'ldap-uri': { type: 'string' }, 'ldap-base-dn': { type: 'string' },
    'ldap-bind-dn': { type: 'string' }, 'ldap-password-file': { type: 'string' }, 'ldap-anonymous': { type: 'boolean' },
  } });
  const [command, arg, file] = positionals;
  const store = values.store!;
  if (!command || values.help) { console.log(HELP); return 0; }
  if (command === 'policy') { process.stdout.write(policyYaml()); return 0; }
  // Undefined means the flag was not given: init then uses the closed default,
  // and settings leaves that choice as it is.
  const knownOnly = choose(values['known-only'], values['allow-unknown'], '--known-only and --allow-unknown');
  const keepQuarantined = choose(values['keep-quarantined'], values['discard-quarantined'], '--keep-quarantined and --discard-quarantined');
  if (command === 'init' && arg) {
    console.log(JSON.stringify(await initMail(store, arg, values.workspace!, values['archive-sent'], knownOnly, values.url, keepQuarantined), null, 2));
    return 0;
  }
  if (command === 'peer' && arg === 'add' && file) {
    if (!values.fingerprint) {
      const card = await fetchCard(file);
      console.log(JSON.stringify(card, null, 2));
      console.log('Confirm the fingerprint with the peer, then rerun peer add with --fingerprint.');
      return 2;
    }
    console.log(JSON.stringify(await addPeer(store, file, values.fingerprint, values.trust), null, 2));
    return 0;
  }
  if (command === 'send' && arg && values.sandbox) return sandboxSend(arg, file);
  const gatewayId = values['gateway-id'] ?? 'openshell';
  const openShellAuth = () => extensionAuth(
    readFileSync(values['gateway-public-key'] ?? join(homedir(), '.local/state/openshell/tls/jwt/public.pem')),
    gatewayId,
    readFileSync(values['tls-cert'] ?? join(store, 'middleware.crt')),
    readFileSync(values['tls-key'] ?? join(store, 'middleware.key')),
  );
  if (command === 'directory' && arg === 'sync') {
    const peers = await syncDirectory(store, {
      uri: values['ldap-uri'], baseDN: values['ldap-base-dn'], bindDN: values['ldap-bind-dn'],
      passwordFile: values['ldap-password-file'], anonymous: values['ldap-anonymous'],
    });
    console.log(JSON.stringify(peers, null, 2));
    return 0;
  }
  const config = readConfig(store);
  if (command === 'settings') {
    // Saves only when a flag was given; always prints the policy now in force.
    const changed = knownOnly !== undefined || keepQuarantined !== undefined;
    console.log(JSON.stringify(changed ? updatePolicy(store, { knownOnly, keepQuarantined }) : mailPolicy(config), null, 2));
    return 0;
  }
  if (command === 'peer' && arg === 'list') { console.log(JSON.stringify(config.peers, null, 2)); return 0; }
  if (command === 'peer' && arg === 'remove' && file) { removePeer(store, file); console.log(`Removed ${file}; peer list updated.`); return 0; }
  if (command === 'sync') {
    const reply = await fetch('http://127.0.0.1:8444/sync', { method: 'POST', signal: AbortSignal.timeout(3000) });
    if (!reply.ok) throw new Error(`sync HTTP ${reply.status}`);
    console.log('sync scheduled'); return 0;
  }
  if (command === 'inbox') {
    const dir = join(config.workspaceDir, 'inbox');
    const files = existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.md')).sort() : [];
    if (arg) { if (!files.includes(arg)) throw new Error('unknown inbox file'); console.log(readFileSync(join(dir, arg), 'utf8')); }
    else for (const name of files) console.log(name);
    return 0;
  }
  if (command === 'outbox') {
    for (const { file, data } of listQueue(store, 'pending')) { const entry = data as QueuedMail; console.log(`${file.slice(0, -5)} ${entry.peer} attempts=${entry.attempts} ${entry.lastError ?? 'queued'}`); }
    for (const { data } of listQueue(store, 'failed')) { const receipt = data as DeliveryReceipt; console.log(`${receipt.id} ${receipt.peer} failed ${receipt.error}`); }
    return 0;
  }
  const keys = await loadKeys(store);
  if (command === 'card') {
    const card = addressCard(config.name, keys, values.url ? endpoint(values.url).origin : config.publicUrl);
    if (values.ldap) { console.log('labeledURI: ' + ldapCardValue(card)); return 0; }
    console.log(JSON.stringify(card, null, 2));
    if (card.publicUrl) console.log(`Share: clamclaw mail peer add ${card.publicUrl} --fingerprint ${card.fingerprint}`);
    return 0;
  }
  if (command === 'sent') {
    const receipts = listQueue(store, 'sent').map(({ data }) => data as DeliveryReceipt);
    if (arg) {
      const failed = listQueue(store, "failed").map(({ data }) => data as DeliveryReceipt);
      const receipt = [...receipts, ...failed].find(item => item.id === arg);
      if (!receipt) throw new Error('unknown receipt');
      if (!receipt.archive) throw new Error('message body was not archived');
      console.log(await decryptMessage(keys, receipt.archive));
    } else for (const r of receipts) console.log(`${r.id} ${r.peer} ${r.timestamp} ${r.archive ? 'archived' : 'receipt only'}`);
    return 0;
  }
  const choice = values.model;
  if (choice !== 'fast' && choice !== 'accurate') throw new Error('--model must be fast or accurate');
  const engine = engineFor(choice);
  if (command === 'send' && arg) {
    const batch = { to: recipients(arg), message: readMailText(file) };
    const report = await engine.scanText(batch.message);
    if (report.verdict !== 'clean') {
      await incidentsFromEnv(store, console.error).record({ source: 'mail_out', via: 'host_send', report, text: batch.message, claw: config.name, from: config.name, to: batch.to });
      throw new Error(`mail blocked: ${report.verdict}`);
    }
    const entries = await prepareBatch(batch, config.name, keys, config.peers, config.archiveSent);
    console.log(JSON.stringify({ status: 'queued', messages: enqueue(store, entries, config.name, keys, config.peers) }));
    return 0;
  }
  if (command === 'serve' || command === 'middleware') {
    let middleware: Awaited<ReturnType<typeof startMailMiddleware>> | undefined;
    let postmaster: Awaited<ReturnType<typeof startPostmaster>> | undefined;
    let submission: Awaited<ReturnType<typeof startSubmission>> | undefined;
    try {
      if (command === 'middleware') {
        const auth = values['insecure-local'] ? undefined : openShellAuth();
        if (values['sandbox-id'] && !auth) throw new Error('sandbox identity binding requires authenticated OpenShell');
        middleware = await startMailMiddleware({ ...config, keys, engine, auth, incidents: incidentsFromEnv(store, console.error), sandboxId: values['sandbox-id'], getPeers: () => readConfig(store).peers, log: console.log }, Number(values['middleware-port']));
        console.log(`clamclaw OpenShell middleware: 127.0.0.1:${middleware.port}`);
      } else {
        postmaster = await startPostmaster({ ...config, getPeers: () => readConfig(store).peers, getPolicy: () => mailPolicy(readConfig(store)), storeDir: store, incidents: incidentsFromEnv(store, console.error), port: Number(values.port), bind: values.bind!, engine, log: console.log });
        submission = await startSubmission(store, keys);
        console.log(`clamclaw inbox: ${values.bind}:${postmaster.port}; local submission: 127.0.0.1:${submission.port}`);
      }
      await new Promise<void>(resolve => { process.once('SIGINT', resolve); process.once('SIGTERM', resolve); });
    } finally { middleware?.close(); await submission?.close(); await postmaster?.close(); }
    return 0;
  }
  throw new Error(HELP);
}
