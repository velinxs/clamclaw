// The prompt-injection classifier's files: where they live and how to get them.
//
// Model: Horizon-Labs/prompt-injection-guard-small (Apache-2.0), pinned to one
// revision. The int8 ONNX file is 268 MB, too big to ship in the npm package,
// so it is downloaded once and every file is checked against a pinned SHA-256
// before it is used.

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModelChoice } from "./classifier.ts";

export const MODEL_ID = "Horizon-Labs/prompt-injection-guard-small";
export const MODEL_REVISION = "e06f9626dc214338093993e1ac7a6bc687b1a555";

/** Files the classifier needs, with the SHA-256 published in the model's SHA256SUMS (LICENSE and NOTICE pinned here). */
export const MODEL_FILES: Record<string, string> = {
  "config.json": "d6264037c9aa4b3d821c1c9a0329572033adbdb622788ecca91c3636066d9622",
  "tokenizer.json": "d7b0f29200689f4cfd05500ca27aefde6b640efed487b8d9f8f7005beeac61b1",
  "tokenizer_config.json": "ea349495764b24570b4560fe2e4a557e5c0a47e6bce782c2409b1d6445cf8633",
  "special_tokens_map.json": "baec30ea10906f16adb8c18af7a34023002c1746542612b8b41c9f09e1351351",
  "onnx/model_quantized.onnx": "5e4511b71f5010358ea714c3dd829187f3c11f3dbbf7f59bf5746b74ed804ef7",
  LICENSE: "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
  NOTICE: "5ffe2383027c7510933df2e7055440edde8c96b67b7a58fb477f9632c72b9c14",
};

/** CLAMCLAW_MODEL_DIR, or a per-revision folder in the user's cache. */
export function defaultModelDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.CLAMCLAW_MODEL_DIR) return env.CLAMCLAW_MODEL_DIR;
  const cache = env.XDG_CACHE_HOME || join(homedir(), ".cache");
  return join(cache, "clamclaw", "models", `prompt-injection-guard-small-${MODEL_REVISION.slice(0, 7)}`);
}

export function haveModel(dir: string): boolean {
  return Object.keys(MODEL_FILES).every((f) => existsSync(join(dir, f)));
}

/** Deletes partial downloads of `dest` left by processes that are no longer running. */
function removeStaleParts(dest: string) {
  const dir = dirname(dest);
  const prefix = `${basename(dest)}.`;
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    const m = name.startsWith(prefix) && /^(\d+)\.part$/.exec(name.slice(prefix.length));
    if (!m) continue;
    const pid = Number(m[1]);
    let alive = pid === process.pid;
    if (!alive) { try { process.kill(pid, 0); alive = true; } catch (e) { alive = (e as NodeJS.ErrnoException).code === "EPERM"; } }
    if (!alive) rmSync(join(dir, name), { force: true });
  }
}

function sha256(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(path).on("data", (c) => h.update(c)).on("error", reject).on("end", () => resolve(h.digest("hex")));
  });
}

/**
 * Downloads any missing model file into `dir`, verifying each one before it
 * takes its final name. A file that fails verification is deleted.
 */
export async function fetchModel(dir: string, log: (line: string) => void = () => {},
  base = `https://huggingface.co/${MODEL_ID}/resolve/${MODEL_REVISION}`): Promise<string> {
  for (const [file, expected] of Object.entries(MODEL_FILES)) {
    const dest = join(dir, file);
    if (existsSync(dest)) continue;
    mkdirSync(dirname(dest), { recursive: true, mode: 0o755 });
    removeStaleParts(dest);
    const tmp = `${dest}.${process.pid}.part`;
    log(`clamclaw model: downloading ${file}`);
    const res = await fetch(`${base}/${file}`, { redirect: "follow", signal: AbortSignal.timeout(30 * 60_000) });
    if (!res.ok || !res.body) throw new Error(`model download failed: ${file}: HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body as ReadableStream<Uint8Array>), createWriteStream(tmp, { mode: 0o644 }));
    const actual = await sha256(tmp);
    if (actual !== expected) {
      rmSync(tmp, { force: true });
      throw new Error(`model file ${file} failed verification (sha256 ${actual}, expected ${expected})`);
    }
    renameSync(tmp, dest);
  }
  log(`clamclaw model: ready in ${dir}`);
  return dir;
}

/** bert-tiny, shipped inside the package (the `fast` choice). */
export const FAST_MODEL_DIR = fileURLToPath(new URL("../models/bert-tiny-injection-detector", import.meta.url));

/** Where the chosen model lives and whether it is there. */
export function modelFor(choice: ModelChoice, env: NodeJS.ProcessEnv = process.env): { dir: string; present: boolean } {
  const dir = choice === "fast" ? env.CLAMCLAW_FAST_MODEL_DIR || FAST_MODEL_DIR : defaultModelDir(env);
  return { dir, present: isPresent(choice, dir) };
}

export function isPresent(choice: ModelChoice, dir: string): boolean {
  return choice === "fast" ? existsSync(join(dir, "onnx", "model.onnx")) : haveModel(dir);
}
