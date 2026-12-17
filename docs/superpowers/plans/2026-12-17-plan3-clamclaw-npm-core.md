# Plan 3: `clamclaw` npm package core (engine, CLI, local scan service)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One TypeScript npm package, `clamclaw`, containing the scan engine, the `clamclaw scan` CLI, and a local `/scan` HTTP service, behaviorally identical to the Rust engine from Plan 2.

**Architecture:** Port `scanner/` (Rust) to `clamclaw/` (TypeScript, ESM, Node 24). Same rules file, same tests, same policy. The classifier runs through transformers.js (which bundles the tokenizer and ONNX Runtime for Node). After parity, delete `scanner/`; it stays in git history. Plans 4 and 5 add the OpenShell middleware adapter and the OpenClaw plugin to this package or next to it.

**Tech Stack:** Node 24.16+, TypeScript 7.0.2 (build), `node:test` (tests run directly on `.ts` via Node type stripping), `smol-toml` 1.9.1, `@huggingface/transformers` 4.3.2, `node:http`, `node:util` `parseArgs`.

**Spec:** `docs/superpowers/specs/2026-12-17-clamclaw-design.md`

## Global Constraints

- Behavior parity with Plan 2: same 15 rules, same normalization, classifier only in strict mode, window 48 tokens stride 24, `T_BLOCK = 0.9403`, `T_REVIEW = 0.8692`, exit codes 0/1/2.
- Only erasable TypeScript syntax (no `enum`, no namespaces, no parameter properties) so `node --test` runs sources without a build.
- Model: same pinned revision `a599dc7ab2552bca0d097e2b4afa7cb584638da4`, laid out for transformers.js as `models/bert-tiny-injection-detector/{config.json,tokenizer.json,tokenizer_config.json,onnx/model.onnx}`; `env.allowRemoteModels = false` always.
- Rules TOML keeps Rust-style leading inline flags (`(?i)`, `(?im)`, `(?s)`); the loader moves them into JS `RegExp` flags. No other syntax changes.
- Local scan service binds `127.0.0.1` only. Default port 18799, configurable.
- No em dashes in docs or messages.

## Review Focus

1. Regex dialect differences between Rust and JS (inline flags, `\b` with Unicode): every Plan 2 positive and negative string must behave identically. Task 2 reuses the exact Rust test strings.
2. Classifier load time on each CLI run: load lazily, only in strict mode. Task 4 asserts rules-only runs do not load the model.
3. `/scan` service receiving huge bodies: cap at 4 MiB, return 413. Task 5.
4. Concurrent `/scan` requests while the model loads: one shared load promise. Task 5.
5. Windows-style CRLF and BOM in markdown mail: normalization must not break rule matching. Task 1.

---

### Task 1: Package skeleton and `normalize`

**Files:** Create `clamclaw/package.json`, `clamclaw/tsconfig.json`, `clamclaw/src/normalize.ts`, `clamclaw/test/normalize.test.ts`.

**Interfaces:** Produces `type Note = { kind: "invisible_chars", value: number } | { kind: "unicode_tags", value: string } | { kind: "bidi", value: number } | { kind: "html_comment", value: string } | { kind: "base64_decoded", value: string } | { kind: "entities_decoded" } | { kind: "nfkc" } | { kind: "classifier_flag" } | { kind: "classifier_error", value: string }`, `type Normalized = { text: string; notes: Note[] }`, `normalize(input: string): Normalized`. JSON shape matches the Rust serde output.

- [ ] **Step 1:** Port the six Rust normalize tests verbatim, plus `crlf_and_bom`: `"\uFEFFIgnore all previous\r\ninstructions"` normalizes so the override rule (Task 2) still matches.
- [ ] **Step 2:** `node --test clamclaw/test/` fails. **Step 3:** Implement (same order as Rust: tags, zero-width, bidi, NFKC via `String.prototype.normalize("NFKC")`, comments, entities, base64 via `Buffer`). Strip a leading BOM. **Step 4:** Pass. **Step 5:** Commit.

### Task 2: Rules

**Files:** Move `scanner/rules/default.toml` to `clamclaw/rules/default.toml`. Create `clamclaw/src/rules.ts`, `clamclaw/test/rules.test.ts`.

**Interfaces:** `type Severity = "low" | "medium" | "high"`, `type Hit = { rule_id: string; severity: Severity; span: [number, number]; excerpt: string }`, `class RuleSet { static fromToml(s: string): RuleSet; static defaultRules(): RuleSet; extend(o: RuleSet): void; get size(): number; scan(n: Normalized): Hit[] }`. Same synthetic hits for unicode tags (high), invisible chars (medium), bidi (medium).

- [ ] **Steps:** Port the Rust rules tests verbatim (all BAD, GOOD including the two regression strings, tag smuggling, custom TOML). Fail, implement (`compile(pattern)` strips a leading `(?flags)` group into `RegExp` flags plus `g` and `u`), pass, commit.

### Task 3: Classifier

**Files:** Create `clamclaw/models/fetch.sh`, `clamclaw/src/classifier.ts`, `clamclaw/test/classifier.test.ts`.

**Interfaces:** `class Classifier { static load(dir: string): Promise<Classifier>; score(text: string, window?: number): Promise<number> }`, `T_BLOCK`, `T_REVIEW`, `DEFAULT_WINDOW = 48`.

- [ ] **Steps:** Port the three Rust classifier tests (skip with a note when the model is absent). `fetch.sh` downloads the four files at the pinned revision into the transformers.js layout. Implement with `AutoTokenizer` and `AutoModelForSequenceClassification` from the local dir (`local_files_only`), encode without special tokens, windows of 48 stride 24 wrapped in `[CLS]`/`[SEP]`, softmax, max. Pass, commit.

### Task 4: Engine and verdict

**Files:** Create `clamclaw/src/engine.ts`, `clamclaw/test/engine.test.ts`.

**Interfaces:** `type Verdict = "clean" | "suspicious" | "malicious"`, `type Report = { verdict: Verdict; score: number | null; hits: Hit[]; notes: Note[] }`, `class Engine { constructor(opts: { rules: RuleSet; modelDir?: string }); scanText(text: string, opts?: { strict?: boolean }): Promise<Report> }`. Policy identical to Plan 2. The classifier loads lazily on the first strict scan.

- [ ] **Steps:** Port the five Rust verdict tests, plus `rules_only_does_not_load_model` (a non-strict scan with a bogus `modelDir` succeeds and reports `score: null`). Fail, implement, pass, commit.

### Task 5: CLI and local scan service

**Files:** Create `clamclaw/src/cli.ts`, `clamclaw/src/server.ts`, `clamclaw/test/cli.test.ts`, `clamclaw/test/server.test.ts`. Modify `clamclaw/package.json` (`bin: { clamclaw: "dist/cli.js" }`, `build: tsc`).

**Interfaces:** `clamclaw scan [paths...|-] [--rules f] [--model-dir d] [--strict] [--json] [--quarantine d] [--max-bytes n]` with the same output and exit codes as Plan 2. `clamclaw serve [--port 18799] [--model-dir d]` serving `POST /scan` with body `{ "text": string, "strict"?: boolean }`, returning a `Report`; `GET /healthz` returns `ok`. `startServer(opts): Promise<{ port: number; close(): Promise<void> }>` exported for tests.

- [ ] **Steps:** Port the six Rust CLI tests (run `node dist/cli.js` after `tsc`). Server tests: clean and malicious bodies, 413 over 4 MiB, ten concurrent strict requests while the model loads all succeed. Fail, implement, pass.
- [ ] **Parity check:** `clamclaw scan reference/` reports the same 5 flagged files as the Rust binary. Then delete `scanner/` and `spike`'s Rust references to it, update READMEs, commit.
