import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultModelDir, fetchModel, haveModel, MODEL_REVISION } from "../src/model.ts";

test("a model file that fails its pinned SHA-256 is rejected and not kept", async () => {
  const server = createServer((_req, res) => res.end("not the model"));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const dir = mkdtempSync(join(tmpdir(), "clamclaw-model-"));
  try {
    await assert.rejects(fetchModel(dir, () => {}, `http://127.0.0.1:${(server.address() as AddressInfo).port}`), /failed verification/);
    assert.deepEqual(readdirSync(dir), [], "nothing left behind, not even a partial file");
    assert.equal(haveModel(dir), false);
  } finally {
    server.close();
  }
});

test("model location: CLAMCLAW_MODEL_DIR wins, otherwise a per-revision cache folder", () => {
  assert.equal(defaultModelDir({ CLAMCLAW_MODEL_DIR: "/models/x" }), "/models/x");
  const dir = defaultModelDir({ XDG_CACHE_HOME: "/cache" });
  assert.equal(dir, `/cache/clamclaw/models/prompt-injection-guard-small-${MODEL_REVISION.slice(0, 7)}`);
  assert.equal(existsSync(join(dir, "config.json")), false);
});

test("partial downloads left by dead processes are removed before downloading", async () => {
  const server = createServer((_req, res) => res.end("not the model"));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const dir = mkdtempSync(join(tmpdir(), "clamclaw-model-"));
  writeFileSync(join(dir, "config.json.999999.part"), "stale");
  try {
    await assert.rejects(fetchModel(dir, () => {}, `http://127.0.0.1:${(server.address() as AddressInfo).port}`));
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    server.close();
  }
});
