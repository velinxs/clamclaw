// Clamclaw public inbox with authenticated, encrypted mail and prompt-injection screening.
//
// POST /inbox  versioned Clamclaw signed, age-encrypted envelope
// GET /config   signed public address card
//
// No LLM here. Order of checks: size, JSON, signature, freshness,
// known sender, replay, decrypt, scan. Mail from a key that is not in the peer list is
// refused with 403 unless the owner turned knownOnly off. Clean mail is rendered
// as markdown into <workspace>/inbox/. Flagged mail is never written to the
// workspace: it is thrown away, or kept in <store>/quarantine/ when
// keepQuarantined is on. A sender who gets as far as the scan gets 201 either
// way, so an attacker cannot probe the scanner.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { prepareMailStorage, publishFile } from "./storage.ts";
import type { Incidents } from "../incidents.ts";
import { addressCard, cardFingerprint, type MailPolicy } from "./config.ts";
import type { Engine, Report } from "../engine.ts";
import { decryptMessage, fingerprint, loadKeys, messageId, verifyMessage, type Keys, type SignedMessage } from "./wire.ts";

export type Peer = { name: string; publicKey: string; encryptionKey: string; endpoint?: string; trusted?: boolean; directory?: string };

export type PostmasterOptions = {
  name: string;
  storeDir: string;
  workspaceDir: string;
  port: number;
  bind: string;
  engine: Engine;
  peers: Peer[];
  getPeers?: () => Peer[];
  /** Read for every message, so changed settings apply without a restart.
   * Without it, strangers are refused and flagged mail is thrown away. */
  getPolicy?: () => MailPolicy;
  publicUrl?: string;
  /** One line per accepted message, for the operator's log. */
  log?: (line: string) => void;
  /** Admin incident log for flagged mail, kept or thrown away. */
  incidents?: Incidents;
};

export const MAX_MAIL = 1024 * 1024;
/** Unknown senders get strict (classifier) scanning, which costs CPU: keep their mail small. */
export const MAX_UNKNOWN_MAIL = 64 * 1024;
const RATE_PER_MIN = 60;
// RFC 3339 timestamps as JavaScript emits them; rejects free-form dates.
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;
const MAX_SKEW_MS = 600_000; // reject messages more than 10 minutes off

const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 64);
const count = (dir: string, ext: string) => {
  try {
    return readdirSync(dir).filter((f) => f.endsWith(ext)).length;
  } catch {
    return 0;
  }
};

function render(m: SignedMessage, text: string, peer: Peer | undefined, report: Report, ts: number): string {
  // Every header value is either ours or canonicalized: senders cannot inject lines.
  const lines = [
    "---",
    peer ? `from: ${safe(peer.name)}` : `from: unknown-${fingerprint(m.publicKey)}`,
    `claimed_from: ${safe(m.from)}`,
    `sender_id: ${fingerprint(m.publicKey)}`,
    `sender_fingerprint: ${cardFingerprint(m.publicKey, m.encryptionKey)}`,
    `known_peer: ${peer !== undefined}`,
    `trusted: ${peer?.trusted === true}`,
    "verified: true",
    `encrypted: ${m.encrypted === true}`,
    `sent: ${new Date(ts).toISOString()}`,
    `received: ${new Date().toISOString()}`,
    `verdict: ${report.verdict}`,
    "---",
    "",
    text,
    "",
  ];
  return lines.join("\n");
}

export async function startPostmaster(opts: PostmasterOptions) {
  prepareMailStorage(opts.storeDir, opts.workspaceDir);
  const keys: Keys = await loadKeys(opts.storeDir);
  const dirs = {
    raw: join(opts.storeDir, "inbox"),
    quarantine: join(opts.storeDir, "quarantine"),
    inbox: join(opts.workspaceDir, "inbox"),
  };
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });

  const inFlight = new Set<string>();
  let strictInFlight = 0;
  let activeRequests = 0;
  let discarded = 0; // flagged messages thrown away since this server started
  // Fixed windows and a bounded table keep unauthenticated clients from
  // retaining memory indefinitely. Expired entries are pruned on demand.
  const hits = new Map<string, { start: number; count: number }>();
  const allowed = (ip: string) => {
    const now = Date.now();
    let bucket = hits.get(ip);
    if (!bucket || now - bucket.start >= 60_000) {
      for (const [key, item] of hits) if (now - item.start >= 60_000) hits.delete(key);
      if (hits.size >= 4096) return false;
      bucket = { start: now, count: 0 };
      hits.set(ip, bucket);
    }
    return ++bucket.count <= RATE_PER_MIN;
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.method === "GET" && req.url === "/config") {
      return send(200, { id: fingerprint(keys.publicKey), ...addressCard(opts.name, keys, opts.publicUrl) });
    }
    if (req.method !== "POST" || req.url !== "/inbox") return send(404, { error: "not found" });
    if (!allowed(req.socket.remoteAddress ?? "?")) return send(429, { error: "rate limited" });

    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_MAIL) return send(413, { error: "too large" });
      chunks.push(c);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return send(400, { error: "invalid JSON" });
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return send(400, { error: "not an object" });
    const m = parsed as SignedMessage;
    const fields = ["from", "timestamp", "message", "signature", "publicKey"] as const;
    if (fields.some((f) => typeof m[f] !== "string")) return send(400, { error: "missing fields" });
    if (typeof m.encrypted !== "boolean") return send(400, { error: "bad encrypted flag" });
    if (m.version !== 1 || typeof m.recipient !== "string" || typeof m.encryptionKey !== "string") return send(400, { error: "unsupported mail format" });
    if (!RFC3339.test(m.timestamp)) return send(400, { error: "bad timestamp" });
    if (!verifyMessage(m)) return send(403, { error: "bad signature" });
    if (!m.encrypted || m.recipient !== keys.encryptionKey) return send(403, { error: "encryption required for this mailbox" });
    const ts = Date.parse(m.timestamp);
    if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > MAX_SKEW_MS) return send(403, { error: "stale" });

    const policy = opts.getPolicy?.() ?? { knownOnly: true, keepQuarantined: false };
    // Identity is the signing key, not the claimed name.
    const peer = (opts.getPeers?.() ?? opts.peers).find((p) => p.publicKey.toLowerCase() === m.publicKey.toLowerCase());
    if (!peer && policy.knownOnly) return send(403, { error: "unknown sender" });
    if (peer && peer.encryptionKey !== m.encryptionKey) return send(403, { error: "sender key changed" });
    if (peer?.trusted !== true && size > MAX_UNKNOWN_MAIL) return send(413, { error: "too large for an untrusted sender" });
    const id = messageId(m);
    const receipt = join(dirs.raw, `${id}.json`);
    if (existsSync(receipt)) return send(409, { error: "replay", id });
    if (inFlight.has(id)) return send(503, { error: "delivery in progress" });
    const strict = peer?.trusted !== true;
    if (inFlight.size >= 64 || (strict && strictInFlight >= 4)) return send(503, { error: "receiver busy" });
    inFlight.add(id);
    if (strict) strictInFlight++;
    try {
      let text: string;
      try { text = await decryptMessage(keys, m); } catch { return send(400, { error: "cannot decrypt" }); }
      if (!text.trim() || text.includes("\0") || Buffer.byteLength(text) > 128 * 1024) return send(400, { error: "invalid mail body" });
      const report = await opts.engine.scanText(text, { strict });
      if (strict && report.score === null && report.verdict === "clean") {
        report.verdict = "suspicious";
        report.notes.push({ kind: "classifier_error", value: "classifier unavailable for untrusted mail" });
      }
      const who = peer ? safe(peer.name) : "unknown";
      const base = `${fingerprint(m.publicKey)}_${id}`;
      const why = [...new Set(report.hits.map((h) => h.rule_id))].join(", ");
      const score = report.score === null ? "" : ` classifier=${report.score.toFixed(3)}`;
      const sender = `${who}${peer?.trusted ? " (trusted)" : ""} key ${fingerprint(m.publicKey)}`;
      const kept = report.verdict === "clean" || policy.keepQuarantined;
      if (report.verdict === "clean") {
        publishFile(dirs.inbox, `${base}.md`, render(m, text, peer, report, ts), 0o644);
        opts.log?.(`mail from ${sender}: clean, delivered to inbox/`);
      } else {
        if (kept) publishFile(dirs.quarantine, `${id}.json`, JSON.stringify({ message: m, report }, null, 2));
        opts.log?.(`mail from ${sender}: ${report.verdict.toUpperCase()}${why ? ` [${why}]` : ""}${score}, ${kept ? "quarantined" : "discarded"}`);
        await opts.incidents?.record({ source: "mail_in", via: "postmaster", report, text, claw: opts.name, from: peer ? peer.name : `unknown-${fingerprint(m.publicKey)}`, to: [opts.name] });
      }
      // The host-only receipt survives restart and is written only after the
      // destination is successfully materialized, so failed writes can retry.
      // For kept mail it holds the encrypted message. For discarded mail it only
      // notes the time and verdict; the file name is what blocks a replay.
      publishFile(dirs.raw, `${id}.json`, JSON.stringify(kept ? m : { discarded: true, received: new Date().toISOString(), verdict: report.verdict }));
      if (!kept) discarded++;
      send(201, { status: "accepted", id });
    } finally { inFlight.delete(id); if (strict) strictInFlight--; }

  };

  const server = createServer({ requestTimeout: 20_000, headersTimeout: 10_000 }, (req, res) => {
    // Limit simultaneous request bodies before buffering or classification.
    if (activeRequests >= 64) { res.writeHead(503, { "connection": "close" }); res.end(); return; }
    activeRequests++;
    handle(req, res).catch(() => {
      if (!res.headersSent) {
        try {
          res.writeHead(500, { "content-type": "application/json" });
          res.end('{"error":"internal"}');
        } catch {
          // socket already gone
        }
      }
    }).finally(() => { activeRequests--; });
  });

  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(opts.port, opts.bind, () => { server.removeListener("error", reject); resolve(); }); });
  return {
    port: (server.address() as AddressInfo).port,
    status: () => ({ inbox: count(dirs.inbox, ".md"), quarantined: count(dirs.quarantine, ".json"), discarded }),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
