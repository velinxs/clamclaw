import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { policyYaml } from "../src/openshell/middleware.ts";

test("shipped openshell/policy.yaml is the generated default policy", () => {
  const file = readFileSync(fileURLToPath(new URL("../openshell/policy.yaml", import.meta.url)), "utf8");
  const body = file.split("\n").filter((line) => !line.startsWith("#")).join("\n").replace(/^\n+/, "");
  assert.equal(body, policyYaml(), "regenerate: clamclaw mail policy, keeping the comment header");
});

test("policy YAML has the one mail route, enforced, through clamclaw, fail closed", () => {
  const yaml = policyYaml();
  for (const line of ["middleware: clamclaw", "on_error: fail_closed", "include: [host.openshell.internal]", "port: 8444",
    "enforcement: enforce", "method: POST", "path: /submit", "- path: /usr/bin/curl", "compatibility: hard_requirement"]) {
    assert.ok(yaml.includes(line), line);
  }
  assert.match(policyYaml(9123), /port: 9123/);
});
