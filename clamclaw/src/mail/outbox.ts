// Outbox: the agent writes markdown files into <workspace>/outbox/ with front matter
//
//   ---
//   to: billing            (or  to: [support, billing, research]  for one-to-many)
//   ---
//   message body
//
// Each file is scanned (rules only: catches exfiltration and injection being
// relayed onward), then signed and age-encrypted separately for every
// recipient and POSTed to that peer's /inbox. Sent files move to outbox/.sent/.
// Anything unsendable (no front matter, unknown peer, flagged body, delivery
// failure) moves to <store>/quarantine/outbox/ with a reason.

import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { randomUUID } from "node:crypto";
import { publishFile } from "./storage.ts";
import type { Engine } from "../engine.ts";
import type { Peer } from "./postmaster.ts";
import { signAndEncrypt, type Keys } from "./wire.ts";

export type OutboxOptions = {
  workspaceDir: string;
  storeDir: string;
  name: string;
  keys: Keys;
  peers: Peer[];
  engine: Engine;
};

export type OutboxResult = { sent: number; held: number; reasons: string[] };

/** Minimal front matter: `to: name` or `to: [a, b]`. Returns null if absent. */
export function parseMail(src: string): { to: string[]; body: string } | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(src);
  if (!m) return null;
  const line = m[1].split(/\r?\n/).find((l) => /^to\s*:/.test(l));
  if (!line) return null;
  const raw = line.replace(/^to\s*:/, "").trim();
  const list = raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1).split(",") : [raw];
  const to = [...new Set(list.map((s) => s.trim()).filter(Boolean))];
  return to.length ? { to, body: m[2] } : null;
}

// One run at a time per outbox: after_tool_call can fire while a previous
// delivery is still in flight, and two runs would send the same file twice.
const running = new Map<string, Promise<unknown>>();

export function processOutbox(o: OutboxOptions): Promise<OutboxResult> {
  const key = join(o.workspaceDir, "outbox");
  const next = (running.get(key) ?? Promise.resolve()).then(() => runOutbox(o));
  running.set(key, next.catch(() => undefined));
  return next;
}

async function runOutbox(o: OutboxOptions): Promise<OutboxResult> {
  const root = join(o.workspaceDir, "outbox");
  const heldDir = join(o.storeDir, "quarantine", "outbox");
  const result: OutboxResult = { sent: 0, held: 0, reasons: [] };
  let fd: number;
  try { fd = openSync(root, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW); } catch { return result; }
  const dir = process.platform === "linux" ? `/proc/self/fd/${fd}` : root;
  const sentDir = join(dir, ".sent");
  let sentFd: number | undefined;
  try {
    mkdirSync(sentDir, { recursive: true });
    sentFd = openSync(sentDir, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    const files = readdirSync(dir).filter((f) => f.endsWith(".md")).sort();

    const hold = (file: string, reason: string, rewrite?: string) => {
      mkdirSync(heldDir, { recursive: true });
      const dest = join(heldDir, `${Date.now()}-${randomUUID()}-${file}`);
      renameSync(join(dir, file), dest);
      if (lstatSync(dest).isSymbolicLink()) { unlinkSync(dest); publishFile(heldDir, basename(dest), "Rejected symbolic link.\n"); }
      if (rewrite !== undefined) publishFile(heldDir, basename(dest), rewrite);
      writeFileSync(`${dest}.reason.txt`, `${reason}\n`);
      result.held++;
      result.reasons.push(`${file}: ${reason}`);
    };

    for (const file of files) {
      let src: string;
      try {
        const input = openSync(join(dir, file), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
          if (!fstatSync(input).isFile()) throw new Error("not a regular file");
          const limit = 128 * 1024;
          const buffer = Buffer.alloc(limit + 1);
          let total = 0;
          while (total < buffer.length) { const n = readSync(input, buffer, total, buffer.length - total, null); if (!n) break; total += n; }
          if (total > limit) throw new Error("mail too large");
          src = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, total));
        } finally { closeSync(input); }
      } catch { hold(file, "not a readable regular mail file"); continue; }
      const mail = parseMail(src);
      if (!mail) {
        hold(file, "missing front matter with a `to:` line");
        continue;
      }
      const unknown = mail.to.filter((n) => !o.peers.some((p) => p.name === n && p.endpoint));
      if (unknown.length) {
        hold(file, `unknown or unreachable recipient(s): ${unknown.join(", ")}`);
        continue;
      }
      const report = await o.engine.scanText(mail.body);
      if (report.verdict !== "clean") {
        hold(file, `scan ${report.verdict}: ${report.hits.map((h) => h.rule_id).join(", ")}`);
        continue;
      }
      const delivered: string[] = [];
      const failed: string[] = [];
      const errors: string[] = [];
      for (const name of mail.to) {
        const peer = o.peers.find((p) => p.name === name)!;
        let ok = false;
        try {
          const msg = await signAndEncrypt(o.keys, o.name, mail.body, peer.encryptionKey);
          const r = await fetch(`${peer.endpoint!.replace(/\/$/, "")}/inbox`, {
            method: "POST",
            body: JSON.stringify(msg),
            redirect: "error",
            signal: AbortSignal.timeout(15_000),
          });
          ok = r.status === 201;
          if (!ok) errors.push(`${name}: HTTP ${r.status}`);
        } catch (e) {
          errors.push(`${name}: ${(e as Error).message}`);
        }
        (ok ? delivered : failed).push(name);
      }
      result.sent += delivered.length;
      if (failed.length) {
        // Keep only the recipients that did not get it, so moving the file back
        // into outbox/ retries them without sending duplicates to the rest.
        const retry = `---\nto: [${failed.join(", ")}]\n---\n${mail.body}`;
        const note = delivered.length ? ` (delivered to ${delivered.join(", ")})` : "";
        hold(file, `delivery failed for ${errors.join("; ")}${note}`, retry);
      } else {
        renameSync(join(dir, file), join(process.platform === "linux" ? `/proc/self/fd/${sentFd}` : sentDir, file));
      }
    }
    return result;
  } finally { if (sentFd !== undefined) closeSync(sentFd); closeSync(fd); }
}
