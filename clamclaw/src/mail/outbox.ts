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

import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
  const to = list.map((s) => s.trim()).filter(Boolean);
  return to.length ? { to, body: m[2] } : null;
}

export async function processOutbox(o: OutboxOptions): Promise<OutboxResult> {
  const dir = join(o.workspaceDir, "outbox");
  const sentDir = join(dir, ".sent");
  const heldDir = join(o.storeDir, "quarantine", "outbox");
  const result: OutboxResult = { sent: 0, held: 0, reasons: [] };
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
  } catch {
    return result;
  }

  const hold = (file: string, reason: string) => {
    mkdirSync(heldDir, { recursive: true });
    const dest = join(heldDir, `${Date.now()}-${file}`);
    renameSync(join(dir, file), dest);
    writeFileSync(`${dest}.reason.txt`, `${reason}\n`);
    result.held++;
    result.reasons.push(`${file}: ${reason}`);
  };

  for (const file of files) {
    const mail = parseMail(readFileSync(join(dir, file), "utf8"));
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
    const failures: string[] = [];
    for (const name of mail.to) {
      const peer = o.peers.find((p) => p.name === name)!;
      const msg = await signAndEncrypt(o.keys, o.name, mail.body, peer.encryptionKey);
      try {
        const r = await fetch(`${peer.endpoint!.replace(/\/$/, "")}/inbox`, { method: "POST", body: JSON.stringify(msg) });
        if (r.status !== 201) failures.push(`${name}: HTTP ${r.status}`);
      } catch (e) {
        failures.push(`${name}: ${(e as Error).message}`);
      }
    }
    if (failures.length) {
      hold(file, `delivery failed for ${failures.join("; ")}`);
    } else {
      mkdirSync(sentDir, { recursive: true });
      renameSync(join(dir, file), join(sentDir, file));
      result.sent += mail.to.length;
    }
  }
  return result;
}
