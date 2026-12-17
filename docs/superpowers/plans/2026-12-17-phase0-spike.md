# Phase 0 Spike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove, in this cloud environment, the six unknowns in the spec before any product code is written.

**Architecture:** Install OpenShell 0.1.13 with the Docker driver, exercise policy, middleware, and sandbox-to-host access with throwaway services, then run one OpenClaw 2026.12.13 agent turn whose tools execute in an OpenShell sandbox. Every result is recorded in `docs/spike/FINDINGS.md`.

**Tech Stack:** OpenShell 0.1.13 CLI and gateway, Docker 29.9.3, Rust 1.97 (content-guard example), Node 22.23, OpenClaw 2026.12.13, `@openclaw/openshell-sandbox` 2026.12.13, Python 3 `http.server` as a throwaway upstream.

**Spec:** `docs/superpowers/specs/2026-12-17-clamclaw-design.md`

## Global Constraints

- OpenShell version: `0.1.9` (snap stable). Changed from 0.1.13 by Task 1 findings.
- OpenClaw and plugin version: `2026.12.13` exactly.
- Compute driver: Docker (no KVM here; cgroup v1 host).
- Nothing from the spike ships. Throwaway files live under `spike/`.
- Each task appends a dated section to `docs/spike/FINDINGS.md`: what was run, what happened, pass or fail, and the consequence for the design.
- If a task fails after one documented fix attempt, record it and continue; the spec's fallback decides the design.

## Review Focus

1. cgroup v1 host: OpenShell may refuse or misbehave; FINDINGS must state the exact error if so (Task 1).
2. Default `from: "openclaw"` image alias removed in 0.1.x: the plugin may fail to create a sandbox; Task 5 uses a custom image and records whether the default works.
3. Middleware sees only decrypted HTTP when `tls` is omitted; Task 3 must hit an HTTPS upstream, not only plain HTTP.
4. `host.openshell.internal` must resolve to the host from both the supervisor and the sandbox with the Docker driver on this host; Task 4 records the resolved address and result.
5. OpenClaw needs a model for an agent turn; Task 5 cannot start without a provider key (see prerequisite).

## Prerequisite (needs the user)

- A model provider API key for OpenClaw's agent turns (Task 5 and 6). Provider choice is the user's. Requested through the environment's credential form, never pasted in chat.

---

### Task 1: OpenShell 0.1.13 runs here

**Files:**
- Create: `docs/spike/FINDINGS.md`
- Create: `spike/README.md` (one line: throwaway spike files, not shipped)

**Interfaces:**
- Produces: a running local OpenShell gateway, registered and selected; `openshell --version` prints `0.1.13`.

- [ ] **Step 1: Get release access.** Attach `ai-openshell/openshell` read-only if the release download is refused by the session proxy.
- [ ] **Step 2: Install.** Run: `OPENSHELL_VERSION=v0.1.13 sh spike/install.sh` (the upstream installer, saved and read before running). Expected: `openshell --version` prints `0.1.13`.
- [ ] **Step 3: Start the local gateway with the Docker driver.** Expected: `openshell gateway list` shows one gateway marked `*`; `openshell sandbox list` returns without error.
- [ ] **Step 4: Smoke sandbox.** Run: `openshell sandbox create --name smoke --from docker.io/library/python:3.13-slim -- python3 -c "print('ok')"`. Expected: prints `ok`.
- [ ] **Step 5: Record and commit.** Append Task 1 section to FINDINGS (including cgroup v1 behavior). Commit `docs/spike/FINDINGS.md spike/README.md`.

### Task 2: Deny-by-default egress and an L7 rule

**Files:**
- Create: `spike/policy-l7.yaml`

**Interfaces:**
- Consumes: Task 1 gateway.
- Produces: a known-good policy shape (binary + host + `protocol: rest` + GET-only rule) that later plans copy.

- [ ] **Step 1: Write `spike/policy-l7.yaml`.** One endpoint `httpbin.org:443`, binary `/usr/bin/curl`, `protocol: rest`, allow `GET /get` only. Lint: `openshell policy lint spike/policy-l7.yaml`. Expected: no errors.
- [ ] **Step 2: Create sandbox with it** from an image that has curl. Expected: Ready.
- [ ] **Step 3: Check allowed.** In sandbox: `curl -s -o /dev/null -w '%{http_code}' https://httpbin.org/get`. Expected: `200`.
- [ ] **Step 4: Check L7 deny.** `curl -s -o /dev/null -w '%{http_code}' -X POST https://httpbin.org/post`. Expected: `403` with JSON body naming the policy.
- [ ] **Step 5: Check host deny.** `curl -s https://example.com`. Expected: connection refused by proxy.
- [ ] **Step 6: Check binary binding.** `python3 -c "import urllib.request;urllib.request.urlopen('https://httpbin.org/get')"`. Expected: denied (python not in the rule).
- [ ] **Step 7: Record the denial log lines** (`openshell` logs command per `reference/nvidia-openshell/observability_logs.md`) and commit.

### Task 3: Custom middleware sees decrypted HTTPS

**Files:**
- Create: `spike/content-guard/` (copy of NVIDIA example at tag `v0.1.13`, unmodified)
- Create: `spike/gateway-middleware.toml` (registration snippet)
- Create: `spike/policy-middleware.yaml`

**Interfaces:**
- Consumes: Task 1 gateway, Task 2 policy shape.
- Produces: confirmed registration TOML and `network_middlewares` policy block for 0.1.13 that the middleware plan builds on.

- [ ] **Step 1: Fetch the example at the release tag** (not `main`), and `cargo build --release`. Expected: binary builds.
- [ ] **Step 2: Run it** on `0.0.0.0:50051`, register in gateway TOML with `allow_insecure_transport = true`, restart gateway. Expected: gateway starts (it calls `Describe`).
- [ ] **Step 3: Policy:** allow curl `POST https://httpbin.org/anything`; attach middleware with `mode: redact`, `terms: ["prototype-secret"]`. Expected: lint passes.
- [ ] **Step 4: Verify over HTTPS.** In sandbox: `curl -s https://httpbin.org/anything -d '{"note":"prototype-secret"}'`. Expected: echoed body contains `[REDACTED]` or `[FILTERED]`, not `prototype-secret`.
- [ ] **Step 5: Verify fail-closed.** Stop the middleware, repeat. Expected: request blocked.
- [ ] **Step 6: Record and commit.**

### Task 4: Agent sandbox reaches a host service under policy and middleware

**Files:**
- Create: `spike/policy-host-service.yaml`

**Interfaces:**
- Consumes: Task 1 gateway, Task 3 middleware registration.
- Produces: the exact endpoint block (`host.openshell.internal`, port, `protocol: rest`, GET and POST rules) the Postmaster policy reuses, or a recorded failure that triggers the spec fallback.

- [ ] **Step 1: Host stand-in Postmaster.** On the host, run `python3 -m http.server 18081` in `spike/` with a file `mail.txt` containing `prototype-secret`. Expected: `curl -s localhost:18081/mail.txt` prints it.
- [ ] **Step 2: Policy:** allow curl `GET /mail.txt` on `host.openshell.internal:18081`; deny everything else; attach the Task 3 middleware to `host.openshell.internal`. Expected: lint passes.
- [ ] **Step 3: Allowed read with scan.** In sandbox: `curl -s http://host.openshell.internal:18081/mail.txt`. Expected: body with the term redacted.
- [ ] **Step 4: L7 deny.** `curl -s -o /dev/null -w '%{http_code}' http://host.openshell.internal:18081/` (directory listing, not in rules). Expected: `403`.
- [ ] **Step 5: Record and commit.** State the resolved host address and whether the spec fallback is needed.

### Task 5: OpenClaw agent turn with tools in an OpenShell sandbox

**Files:**
- Create: `spike/agent-image/Dockerfile` (base `python:3.13-slim` plus `coreutils findutils curl`; meets the image contract in the spec)
- Create: `spike/openclaw.json5` (sandbox backend `openshell`, mode `mirror`, `from` set to the built image tag, `policy` set to an absolute path of a copy of `spike/policy-l7.yaml`)

**Interfaces:**
- Consumes: Task 1 gateway, Task 2 policy, prerequisite model key.
- Produces: a working OpenClaw config skeleton the plugin plan extends.

- [ ] **Step 1: Install** `npm i -g openclaw@2026.12.13` and `openclaw plugins install @openclaw/openshell-sandbox@2026.12.13`. Expected: `openclaw plugins inspect openshell --runtime --json` shows enabled after restart.
- [ ] **Step 2: Build the agent image** with Docker and tag it. Expected: image present in `docker images`.
- [ ] **Step 3: Default alias check.** With `from: "openclaw"`, trigger one turn. Record result (expected to fail on 0.1.x).
- [ ] **Step 4: Custom image.** With `from` set to the built tag, ask the agent to run `uname -a` and `curl https://example.com`. Expected: `uname` output from the sandbox; curl denied by policy; `openclaw sandbox list` shows the sandbox.
- [ ] **Step 5: Record and commit.**

### Task 6: Can a plugin change what the model sees from a file read

**Files:**
- Create: `spike/probe-plugin/` (minimal OpenClaw plugin registering `tool_result_persist` and `before_tool_call` on `read`)

**Interfaces:**
- Consumes: Task 5 setup.
- Produces: the decision for the file-read hook in the plugin plan.

- [ ] **Step 1: Plant** `workspace/notes.txt` containing the marker `CLAMCLAW-PROBE-7731`.
- [ ] **Step 2: Hook A:** `tool_result_persist` replaces the marker with `[SCANNED]`. Ask the agent to quote the file. Expected: record whether the reply contains the marker or `[SCANNED]`.
- [ ] **Step 3: Hook B:** `before_tool_call` on `read` blocks when the target file contains the marker. Expected: record the agent's reply.
- [ ] **Step 4: Record which hook works and commit.**

### Task 7: Decide and hand off

**Files:**
- Modify: `docs/spike/FINDINGS.md` (summary table: unknown, result, design consequence)
- Modify: `docs/superpowers/specs/2026-12-17-clamclaw-design.md` (apply fallbacks if any)

- [ ] **Step 1: Write the summary table** and update the spec where a finding changes it.
- [ ] **Step 2: Commit and report to the user** before writing Plans 2 to 6.

## Later plans (written after this spike, one per subsystem)

2. Scanner core and `clamclaw-scan` CLI (Rust).
3. OpenShell middleware service (Rust, on the 0.1.13 contract confirmed in Task 3).
4. Postmaster inside the OpenClaw plugin: OpenFused-compatible HTTPS mailbox, replay protection, filter chain, optional named tunnel.
5. OpenClaw plugin, sandbox image, and the two policies.
6. Demo scenario, video, DEV post, survey.
