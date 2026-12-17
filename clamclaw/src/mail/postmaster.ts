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

import { createServer } from "node:http";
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
};

export const MAX_MAIL = 1024 * 1024;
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

function render(m: SignedMessage, text: string, peer: Peer | undefined, report: Report): string {
  return [
    "---",
    `from: ${safe(peer?.name ?? m.from)}`,
    `sender_id: ${safe(m.from)}`,
    `known_peer: ${peer !== undefined}`,
    `trusted: ${peer?.trusted === true}`,
    "verified: true",
    `encrypted: ${m.encrypted}`,
    `sent: ${m.timestamp}`,
    `received: ${new Date().toISOString()}`,
    `verdict: ${report.verdict}`,
    "---",
    "",
    text,
    "",
  ].join("\n");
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

  const server = createServer(async (req, res) => {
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

    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_MAIL) return send(413, { error: "too large" });
      chunks.push(c);
    }
    let m: SignedMessage;
    try {
      m = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return send(400, { error: "invalid JSON" });
    }
    const fields = ["from", "timestamp", "message", "signature", "publicKey"] as const;
    if (fields.some((f) => typeof m[f] !== "string")) return send(400, { error: "missing fields" });
    if (!verifyMessage(m)) return send(403, { error: "bad signature" });
    const ts = Date.parse(m.timestamp);
    if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > MAX_SKEW_MS) return send(403, { error: "stale" });
    if (!remember(m.signature)) return send(409, { error: "replay" });

    let text: string;
    try {
      text = await decryptMessage(keys, m);
    } catch {
      return send(400, { error: "cannot decrypt" });
    }

    // Identity is the signing key, not the claimed name.
    const peer = opts.peers.find((p) => p.publicKey === m.publicKey.trim());
    const report = await opts.engine.scanText(text, { strict: peer?.trusted !== true });
    const base = `${stamp()}_from-${safe(peer?.name ?? m.from)}-${fingerprint(m.publicKey)}_to-${safe(opts.name)}`;
    writeFileSync(join(dirs.raw, `${base}.json`), JSON.stringify(m));

    if (report.verdict === "clean") {
      writeFileSync(join(dirs.inbox, `${base}.md`), render(m, text, peer, report));
    } else {
      writeFileSync(join(dirs.quarantine, `${base}.json`), JSON.stringify({ message: m, report }, null, 2));
    }
    send(201, { status: "accepted" });
  });

  await new Promise<void>((resolve) => server.listen(opts.port, opts.bind, resolve));
  return {
    port: (server.address() as AddressInfo).port,
    status: () => ({ inbox: count(dirs.inbox, ".md"), quarantined: count(dirs.quarantine, ".json") }),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
