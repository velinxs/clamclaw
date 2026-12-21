// Admin record of every prompt injection clamclaw catches and every risky tool
// call the action guard stops.
//
// Always on: one line per incident appended to a plain log file
//   CLAMCLAW_INCIDENT_LOG     path (default <store>/incidents.log)
// The line has time, where it was caught, verdict, rules, classifier score and
// who was involved, but never the message text: injected text often carries
// whatever secrets the attacker was trying to pull.
//
// Optional: the full text, encrypted to an operator's age public key, one
// standard age file per incident. The host and the agent can write these but
// never read them. Open one with: age -d -i operator-key.txt <file>.age
//   CLAMCLAW_FORENSICS_RECIPIENT  age public key (age1...); turns this on
//   CLAMCLAW_FORENSICS_DIR        where records go (default <store>/forensics)
//   CLAMCLAW_FORENSICS_URL        optional HTTPS endpoint; each record is POSTed
//                                 there and the local copy removed once accepted
//   CLAMCLAW_FORENSICS_TOKEN      optional bearer token for that endpoint
//
// The gateway process (tool results, incoming mail) and the OpenShell
// middleware process (outgoing mail) both append to the same log.

import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Encrypter } from "age-encryption";
import type { Report } from "./engine.ts";
import { validAgeRecipient } from "./mail/wire.ts";

export type Incident = {
  /** Where it was caught. */
  source: "tool_result" | "tool_call" | "mail_in" | "mail_out";
  /** Which part of clamclaw caught it. */
  via: "tool_middleware" | "action_guard" | "postmaster" | "openshell_middleware" | "host_send";
  report: Report;
  text: string;
  claw?: string;
  tool?: string;
  from?: string;
  to?: string[];
};

export type Incidents = { record: (incident: Incident) => Promise<void>; logFile: string; forensicsDir?: string };

const MAX_TEXT = 256 * 1024;
const MAX_UPLOADS_PER_FLUSH = 50;

/** One log field: no spaces, newlines or control characters, bounded length. */
const field = (value: string | undefined) => (value ? value.replace(/[\s\x00-\x1f\x7f=]+/g, "_").slice(0, 120) : "-");

export function incidentLine(time: string, i: Incident, record?: string): string {
  const r = i.report;
  const rules = [...new Set(r.hits.map((h) => h.rule_id))].join(",");
  return [
    time,
    `source=${i.source}`,
    `via=${i.via}`,
    `verdict=${r.verdict}`,
    `rules=${field(rules)}`,
    `score=${r.score === null ? "-" : r.score.toFixed(3)}`,
    `claw=${field(i.claw)}`,
    `tool=${field(i.tool)}`,
    `from=${field(i.from)}`,
    `to=${field(i.to?.join(","))}`,
    `record=${field(record)}`,
  ].join(" ");
}

export function incidentsFromEnv(storeDir: string, log: (line: string) => void, env: NodeJS.ProcessEnv = process.env): Incidents {
  const logFile = env.CLAMCLAW_INCIDENT_LOG?.trim() || join(storeDir, "incidents.log");
  const forensics = forensicsConfig(storeDir, log, env);
  let flushing = false;

  const flush = async () => {
    if (!forensics?.url || flushing) return;
    flushing = true;
    try {
      const pending = readdirSync(forensics.dir).filter((f) => f.endsWith(".age")).sort().slice(0, MAX_UPLOADS_PER_FLUSH);
      for (const name of pending) {
        const res = await fetch(forensics.url, {
          method: "POST",
          headers: { "content-type": "application/octet-stream", "x-clamclaw-record": name, ...(forensics.token ? { authorization: `Bearer ${forensics.token}` } : {}) },
          body: readFileSync(join(forensics.dir, name)),
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        unlinkSync(join(forensics.dir, name));
      }
    } catch (error) {
      log(`clamclaw forensics: upload failed (${(error as Error).message}); records kept in ${forensics.dir}`);
    } finally {
      flushing = false;
    }
  };

  const encrypt = async (time: string, i: Incident): Promise<string | undefined> => {
    if (!forensics) return undefined;
    const truncated = Buffer.byteLength(i.text) > MAX_TEXT;
    const body = {
      version: 1, time, source: i.source, via: i.via, claw: i.claw, tool: i.tool, from: i.from, to: i.to,
      verdict: i.report.verdict, score: i.report.score, hits: i.report.hits, notes: i.report.notes, truncated,
      text: truncated ? Buffer.from(i.text).subarray(0, MAX_TEXT).toString("utf8") : i.text,
    };
    const e = new Encrypter();
    e.addRecipient(forensics.recipient);
    const name = `${time.replace(/[:.]/g, "-")}_${i.source}_${randomBytes(4).toString("hex")}.age`;
    writeFileSync(join(forensics.dir, name), await e.encrypt(JSON.stringify(body)), { mode: 0o600, flag: "wx" });
    return name;
  };

  return {
    logFile,
    forensicsDir: forensics?.dir,
    async record(incident) {
      const time = new Date().toISOString();
      let record: string | undefined;
      try { record = await encrypt(time, incident); }
      catch (error) { log(`clamclaw forensics: could not encrypt ${incident.source} record (${(error as Error).message})`); }
      try {
        mkdirSync(dirname(logFile), { recursive: true, mode: 0o700 });
        // One write per line with O_APPEND, so both processes can share the file.
        appendFileSync(logFile, incidentLine(time, incident, record) + "\n", { mode: 0o600 });
      } catch (error) {
        log(`clamclaw incidents: could not write ${logFile} (${(error as Error).message})`);
      }
      if (record) void flush();
    },
  };
}

function forensicsConfig(storeDir: string, log: (line: string) => void, env: NodeJS.ProcessEnv) {
  const recipient = env.CLAMCLAW_FORENSICS_RECIPIENT?.trim();
  if (!recipient) return undefined;
  if (!validAgeRecipient(recipient)) {
    log("clamclaw forensics: OFF, CLAMCLAW_FORENSICS_RECIPIENT is not an age public key (age1...)");
    return undefined;
  }
  const url = env.CLAMCLAW_FORENSICS_URL?.trim() || undefined;
  if (url) {
    let ok = false;
    try {
      const u = new URL(url);
      const local = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
      ok = u.protocol === "https:" || (u.protocol === "http:" && local);
    } catch { /* reported below */ }
    if (!ok) {
      log("clamclaw forensics: OFF, CLAMCLAW_FORENSICS_URL must be https:// (http:// only for localhost)");
      return undefined;
    }
  }
  const dir = env.CLAMCLAW_FORENSICS_DIR?.trim() || join(storeDir, "forensics");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return { recipient, url, dir, token: env.CLAMCLAW_FORENSICS_TOKEN?.trim() || undefined };
}
