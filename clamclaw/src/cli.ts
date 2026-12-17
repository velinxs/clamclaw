#!/usr/bin/env node
// clamclaw: clamscan-style prompt-injection scanning for agent inputs.
//   clamclaw scan [paths...|-] [--strict] [--json] [--quarantine dir] [--rules f] [--model-dir d] [--max-bytes n]
//   clamclaw serve [--port 18799] [--model-dir d]
// Exit codes (scan): 0 nothing found, 1 suspicious or malicious found, 2 error.

import { closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Engine, type Report } from "./engine.ts";
import { RuleSet } from "./rules.ts";
import { startServer } from "./server.ts";

const DEFAULT_MODEL_DIR = fileURLToPath(new URL("../models/bert-tiny-injection-detector", import.meta.url));

function modelDir(arg?: string): string | undefined {
  const dir = arg ?? process.env.CLAMCLAW_MODEL_DIR ?? DEFAULT_MODEL_DIR;
  if (existsSync(join(dir, "onnx", "model.onnx"))) return dir;
  console.error("classifier: off (model not found; run models/fetch.sh)");
  return undefined;
}

type Input = { text: string; truncated: boolean } | { skipped: "binary" };

function readInput(path: string, max: number): Input {
  const size = lstatSync(path).size;
  const fd = openSync(path, "r");
  const buf = Buffer.alloc(Math.min(size, max));
  try {
    readSync(fd, buf, 0, buf.length, 0);
  } finally {
    closeSync(fd);
  }
  if (buf.subarray(0, 8192).includes(0)) return { skipped: "binary" };
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(buf), truncated: size > max };
  } catch {
    return { skipped: "binary" };
  }
}

/** Regular files under the given paths; symlinks are never followed. */
function collect(paths: string[]): string[] {
  const out: string[] = [];
  const walk = (p: string) => {
    const st = lstatSync(p);
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) {
      for (const name of readdirSync(p).sort()) walk(join(p, name));
    } else if (st.isFile()) {
      out.push(p);
    }
  };
  for (const p of paths) walk(p);
  return out;
}

function quarantine(file: string, dir: string, n: number, report: unknown): string {
  mkdirSync(dir, { recursive: true });
  const name = `${Math.floor(Date.now() / 1000)}-${n}-${basename(file)}`;
  const dest = join(dir, name);
  try {
    renameSync(file, dest);
  } catch {
    copyFileSync(file, dest);
    unlinkSync(file);
  }
  writeFileSync(`${dest}.json`, JSON.stringify(report, null, 2));
  return dest;
}

function line(path: string, r: Report): string {
  const ids = r.hits.map((h) => h.rule_id);
  const score = r.score === null ? "" : ` score=${r.score.toFixed(3)}`;
  return `${path}: ${r.verdict.toUpperCase()}${ids.length ? ` [${ids.join(",")}]` : ""}${score}`;
}

async function scan(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      rules: { type: "string" },
      "model-dir": { type: "string" },
      strict: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      quarantine: { type: "string" },
      "max-bytes": { type: "string", default: String(4 * 1024 * 1024) },
    },
  });
  if (positionals.length === 0) throw new Error("usage: clamclaw scan <paths...|->");
  const rules = RuleSet.defaultRules();
  if (values.rules) rules.extend(RuleSet.fromToml(readFileSync(values.rules, "utf8")));
  const engine = new Engine({ rules, modelDir: values.strict ? modelDir(values["model-dir"]) : undefined });
  const max = Number(values["max-bytes"]);
  let scanned = 0;
  let flagged = 0;
  let moved = 0;

  const handle = async (path: string, input: Input, file?: string) => {
    scanned++;
    if ("skipped" in input) {
      console.log(values.json ? JSON.stringify({ path, verdict: null, skipped: input.skipped }) : `${path}: SKIPPED (${input.skipped})`);
      return;
    }
    const r = await engine.scanText(input.text, { strict: values.strict });
    const value = { path, ...r, skipped: null, truncated: input.truncated };
    console.log(values.json ? JSON.stringify(value) : line(path, r));
    if (r.verdict !== "clean") {
      flagged++;
      if (values.quarantine && file) {
        const dest = quarantine(file, values.quarantine, ++moved, value);
        console.error(`quarantined ${path} -> ${dest}`);
      }
    }
  };

  if (positionals.includes("-")) {
    await handle("-", { text: readFileSync(0, "utf8"), truncated: false });
  }
  for (const f of collect(positionals.filter((p) => p !== "-"))) {
    await handle(f, readInput(f, max), f);
  }
  console.error(`scanned ${scanned} inputs, ${flagged} flagged`);
  return flagged > 0 ? 1 : 0;
}

async function serve(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: { port: { type: "string", default: "18799" }, "model-dir": { type: "string" } },
  });
  const s = await startServer({ port: Number(values.port), modelDir: modelDir(values["model-dir"]) });
  console.error(`clamclaw scan service on http://127.0.0.1:${s.port}`);
  return new Promise(() => {});
}

const [cmd, ...rest] = process.argv.slice(2);
const run = cmd === "scan" ? scan : cmd === "serve" ? serve : null;
if (!run) {
  console.error("usage: clamclaw <scan|serve> ...");
  process.exit(2);
}
run(rest).then(
  (code) => process.exit(code),
  (e) => {
    console.error(`error: ${(e as Error).message}`);
    process.exit(2);
  },
);
