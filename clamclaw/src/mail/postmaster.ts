// Postmaster: lightweight OpenFused-compatible inbox with prompt-injection screening.
//
// POST /inbox  signed (optionally age-encrypted) message, OpenFused wire format
// GET  /config   { id, name, publicKey, encryptionKey } for peers to import (OpenFused format)
// GET  /profile  PROFILE.md-style text (OpenFused format)
//
// No LLM here. Order of checks: size, JSON, signature, freshness, replay,
// decrypt, scan. Clean mail is rendered as markdown into <workspace>/inbox/;
// flagged mail goes to <store>/quarantine/ and is never written to the workspace.
// The sender gets 201 either way, so an attacker cannot probe the scanner.

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Engine, Report } from "../engine.ts";
import { decryptMessage, fingerprint, loadKeys, verifyMessage, type Keys, type SignedMessage } from "./wire.ts";

export type Peer = { name: string; publicKey: string; encryptionKey: string; endpoint?: string; trusted?: boolean };

export type PostmasterOptions = {
  name: string;
  storeDir: string;
  workspaceDir: string;
  port: number;
  bind: string;
  engine: Engine;
  peers: Peer[];
  /** One line per accepted message, for the operator's log. */
  log?: (line: string) => void;
};

export const MAX_MAIL = 1024 * 1024;
/** Unknown senders get strict (classifier) scanning, which costs CPU: keep their mail small. */
export const MAX_UNKNOWN_MAIL = 64 * 1024;
const RATE_PER_MIN = 60;
// RFC 3339 as OpenFused (chrono) and JavaScript emit it; rejects free-form dates.
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;
const MAX_SKEW_MS = 600_000; // OpenFused rejects messages more than 10 minutes off

const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");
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
  const keys: Keys = await loadKeys(opts.storeDir);
  const dirs = {
    raw: join(opts.storeDir, "inbox"),
    quarantine: join(opts.storeDir, "quarantine"),
    inbox: join(opts.workspaceDir, "inbox"),
  };
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });

  // Signatures seen within the freshness window; older ones are rejected as stale anyway.
  const seen = new Map<string, number>();
  const remember = (sig: string) => {
    const now = Date.now();
    for (const [k, t] of seen) if (now - t > 2 * MAX_SKEW_MS) seen.delete(k);
    if (seen.has(sig)) return false;
    seen.set(sig, now);
    return true;
  };

  // Simple per-IP rate limit: unauthenticated senders cost CPU (strict scan) and disk.
  const hits = new Map<string, number[]>();
  const allowed = (ip: string) => {
    const now = Date.now();
    const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
    recent.push(now);
    hits.set(ip, recent);
    return recent.length <= RATE_PER_MIN;
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.method === "GET" && req.url === "/config") {
      return send(200, { id: fingerprint(keys.publicKey), name: opts.name, publicKey: keys.publicKey, encryptionKey: keys.encryptionKey });
    }
    if (req.method === "GET" && req.url === "/profile") {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
      return res.end(`# ${opts.name}\n\nclamclaw mailbox (OpenFused-compatible).\n\n- signing key: ${keys.publicKey}\n- encryption key: ${keys.encryptionKey}\n`);
    }
    // OpenFused also accepts POST /inbox/{name} for multi-tenant compatibility.
    const isInbox = req.url === "/inbox" || /^\/inbox\/[^/]+$/.test(req.url ?? "");
    if (req.method !== "POST" || !isInbox) return send(404, { error: "not found" });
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
    if (m.encrypted !== undefined && typeof m.encrypted !== "boolean") return send(400, { error: "bad encrypted flag" });
    if (!RFC3339.test(m.timestamp)) return send(400, { error: "bad timestamp" });
    if (!verifyMessage(m)) return send(403, { error: "bad signature" });
    const ts = Date.parse(m.timestamp);
    if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > MAX_SKEW_MS) return send(403, { error: "stale" });

    // Identity is the signing key, not the claimed name.
    const peer = opts.peers.find((p) => p.publicKey.toLowerCase() === m.publicKey.toLowerCase());
    if (!peer && size > MAX_UNKNOWN_MAIL) return send(413, { error: "too large for an unknown sender" });
    // verifyMessage only accepts the canonical signature encoding, so the string is a safe replay key.
    if (!remember(m.signature)) return send(409, { error: "replay" });

    let text: string;
    try {
      text = await decryptMessage(keys, m);
    } catch {
      return send(400, { error: "cannot decrypt" });
    }

    const report = await opts.engine.scanText(text, { strict: peer?.trusted !== true });
    const who = peer ? safe(peer.name) : "unknown";
    const base = `${stamp()}_from-${who}-${fingerprint(m.publicKey)}_to-${safe(opts.name)}`;
    writeFileSync(join(dirs.raw, `${base}.json`), JSON.stringify(m));

    const why = [...new Set(report.hits.map((h) => h.rule_id))].join(", ");
    const score = report.score === null ? "" : ` classifier=${report.score.toFixed(3)}`;
    const sender = `${who}${peer?.trusted ? " (trusted)" : ""} key ${fingerprint(m.publicKey)}`;
    if (report.verdict === "clean") {
      writeFileSync(join(dirs.inbox, `${base}.md`), render(m, text, peer, report, ts));
      opts.log?.(`mail from ${sender}: clean, delivered to inbox/`);
    } else {
      writeFileSync(join(dirs.quarantine, `${base}.json`), JSON.stringify({ message: m, report }, null, 2));
      opts.log?.(`mail from ${sender}: ${report.verdict.toUpperCase()}${why ? ` [${why}]` : ""}${score}, quarantined`);
    }
    send(201, { status: "accepted" });
  };

  const server = createServer((req, res) => {
    // Never let one bad request take the Gateway process down.
    handle(req, res).catch(() => {
      if (!res.headersSent) {
        try {
          res.writeHead(500, { "content-type": "application/json" });
          res.end('{"error":"internal"}');
        } catch {
          // socket already gone
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(opts.port, opts.bind, resolve));
  return {
    port: (server.address() as AddressInfo).port,
    status: () => ({ inbox: count(dirs.inbox, ".md"), quarantined: count(dirs.quarantine, ".json") }),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
