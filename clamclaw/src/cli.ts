#!/usr/bin/env node
// clamclaw: clamscan-style prompt-injection scanning for agent inputs.
//   clamclaw scan [paths...|-] [--strict [--fast|--accurate]] [--json] [--quarantine dir] [--rules f] [--model-dir d] [--max-bytes n]
//   clamclaw model fetch
// Exit codes (scan): 0 nothing found, 1 suspicious or malicious found, 2 error.

import { closeSync, copyFileSync, existsSync, lstatSync, statSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { engineFor, type Report } from "./engine.ts";
import { defaultModelDir, fetchModel, isPresent, modelFor } from "./model.ts";
import { RuleSet } from "./rules.ts";


type Input = { text: string; truncated: boolean } | { skipped: "binary" | "symlink" };

function readInput(path: string, max: number): Input {
  const size = statSync(path).size;
  const fd = openSync(path, "r");
  const buf = Buffer.alloc(Math.min(size, max));
  try {
    readSync(fd, buf, 0, buf.length, 0);
  } finally {
    closeSync(fd);
  }
  // Binary means mostly NUL bytes or undecodable, not "contains one NUL": a
  // single stray byte must not let a text file skip the scan.
  const sample = buf.subarray(0, 8192);
  const nul = sample.filter((b) => b === 0).length;
  const text = new TextDecoder("utf-8").decode(buf); // lenient: a cut multibyte char at the end is fine
  const sampleText = text.slice(0, 8192);
  const bad = (sampleText.match(/\uFFFD/g) ?? []).length;
  if (nul * 10 > sample.length || bad * 10 > sampleText.length) return { skipped: "binary" };
  return { text, truncated: size > max };
}

/** Regular files under the given paths. Paths named on the command line are
 *  followed if they are symlinks; links found while walking directories are not. */
function collect(paths: string[]): Array<{ path: string; skipped?: "symlink" }> {
  const out: Array<{ path: string; skipped?: "symlink" }> = [];
  const walk = (p: string, top: boolean) => {
    const st = top ? statSync(p) : lstatSync(p);
    if (st.isSymbolicLink()) {
      out.push({ path: p, skipped: "symlink" });
    } else if (st.isDirectory()) {
      for (const name of readdirSync(p).sort()) walk(join(p, name), false);
    } else if (st.isFile()) {
      // A named link is scanned (and quarantined) as the file it points to.
      out.push({ path: top ? realpathSync(p) : p });
    }
  };
  for (const p of paths) walk(p, true);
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
  const ids = [...new Set(r.hits.map((h) => h.rule_id))];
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
      fast: { type: "boolean", default: false },
      accurate: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      quarantine: { type: "string" },
      "max-bytes": { type: "string", default: String(4 * 1024 * 1024) },
    },
  });
  if (positionals.length === 0) throw new Error("usage: clamclaw scan <paths...|->");
  const rules = RuleSet.defaultRules();
  if (values.rules) rules.extend(RuleSet.fromToml(readFileSync(values.rules, "utf8")));
  if (values.fast && values.accurate) throw new Error("choose one of --fast and --accurate");
  let choice: "fast" | "accurate" = values.fast ? "fast" : "accurate";
  let dir = values["model-dir"] || modelFor(choice).dir;
  let classify = values.strict;
  if (classify && !isPresent(choice, dir)) {
    const fast = modelFor("fast");
    if (choice === "accurate" && !values["model-dir"] && fast.present) {
      console.error("classifier: accurate model not downloaded (run: clamclaw model fetch); using --fast");
      choice = "fast";
      dir = fast.dir;
    } else {
      console.error(`classifier: off (${choice} model not found${choice === "accurate" ? "; run: clamclaw model fetch" : ""})`);
      classify = false;
    }
  }
  const engine = engineFor(choice, { rules, modelDir: dir });
  const max = Number(values["max-bytes"]);
  let scanned = 0;
  let skipped = 0;
  let flagged = 0;
  let moved = 0;

  const handle = async (path: string, input: Input, file?: string) => {
    if ("skipped" in input) {
      skipped++;
      console.log(values.json ? JSON.stringify({ path, verdict: null, skipped: input.skipped }) : `${path}: SKIPPED (${input.skipped})`);
      return;
    }
    scanned++;
    const r = await engine.scanText(input.text, { classifier: classify ? "required" : "off" });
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
    await handle(f.path, f.skipped ? { skipped: f.skipped } : readInput(f.path, max), f.path);
  }
  console.error(`scanned ${scanned} inputs, ${flagged} flagged${skipped ? `, ${skipped} skipped` : ""}`);
  return flagged > 0 ? 1 : 0;
}

const [cmd, ...rest] = process.argv.slice(2);
async function model(argv: string[]): Promise<number> {
  if (argv[0] !== "fetch") throw new Error("usage: clamclaw model fetch");
  const dir = defaultModelDir();
  await fetchModel(dir, console.error);
  console.log(dir);
  return 0;
}

const run = cmd === "scan" ? scan : cmd === "mail" ? (await import("./mail/cli.ts")).mail : cmd === "model" ? model : null;
if (!run) {
  console.error("usage: clamclaw scan <paths...|-> [--strict [--fast|--accurate]] [--json] [--quarantine dir] | clamclaw mail <command> | clamclaw model fetch");
  process.exit(2);
}
run(rest).then(
  (code) => process.exit(code),
  (e) => {
    console.error(`error: ${(e as Error).message}`);
    process.exit(2);
  },
);
