# Phase 0 spike findings

Environment: Claude Code cloud container, kernel 6.18 (Landlock active, seccomp, user namespaces), cgroup v1, Docker 29.9.3, no systemd, no KVM, outbound HTTPS only via a local TLS-intercepting proxy at 127.0.0.1:44661.

## Task 1: OpenShell runs here (2026-12-17): PASS, with a version change

What happened:
- OpenShell 0.1.13 CLI and gateway tarballs install fine, but the 0.1.13 gateway needs a separate `openshell-driver-docker` binary. It is not in the 0.1.13 release assets or the gateway image; it lives in `ai-openshell/desktop`, which publishes no releases.
- Linux packaging: 0.1.13's installer no longer ships deb/rpm and defaults to snap. The Snap Store's stable channel is **0.1.9** (beta 0.1.10-pre.6, edge 0.1.10-dev). So on Linux, the version people can install today is 0.1.9.
- OpenShell 0.1.9 (from the stable snap, binaries extracted with `unsquashfs`) has the Docker driver built into the gateway and works here.
- Gateway config that works (`spike/gateway.toml`): schema v2, `compute_driver = "docker"`, supervisor host networking, `https_proxy` + `proxy_ca_bundle` for this environment's proxy, and `[openshell.gateway.auth] allow_unauthenticated_users = true` (loopback-only spike). Started like the snap wrapper: `openshell-gateway generate-certs --output-dir $OPENSHELL_LOCAL_TLS_DIR --server-san host.openshell.internal`, then `openshell-gateway --config ...`.
- `openshell gateway add https://127.0.0.1:17670 --local --name local` registers it (mTLS).
- The CLI needs a local `ssh` client to attach to sandbox output (`apt-get install openssh-client`); without it, create succeeds but the CLI prints "No such file or directory".
- cgroup v1 did not block anything.
- Smoke: `openshell sandbox create --name smoke --from docker.io/library/python:3.13-slim -- python3 -c "print('sandbox-ok')"` prints `sandbox-ok`. Default policy loaded (`status=loaded`).

Consequence for the design:
- **Target OpenShell 0.1.9 (snap stable)**, not 0.1.13. 0.1.9 already has supervisor middleware with HTTP hooks (`docs.nvidia.com/openshell/v0.1.9/extensibility/supervisor-middleware/operations.md`). Re-check the version on Dec 22 in case stable moves.
- Setup instructions for users: `snap install openshell` on Linux, Homebrew on macOS.

## Task 2: Deny-by-default egress and an L7 rule (2026-12-17): PASS

Policy: `spike/policy-l7.yaml` (default filesystem section + one `network_policies` entry: `httpbin.org:443`, `protocol: rest`, `enforcement: enforce`, allow `GET /get`, binary `/usr/bin/curl`). Image: `spike/agent-image/Dockerfile` (python:3.13-slim + curl).

Results (inside the sandbox, `spike/l7-checks.sh`):
1. `curl GET https://httpbin.org/get` -> 200. Log: `HTTP:GET [INFO] ALLOWED GET https://httpbin.org/get [policy:httpbin_get_only engine:l7]`.
2. `curl -X POST https://httpbin.org/post` -> 403 with JSON `{"error":"policy_denied","policy":"httpbin_get_only","rule":"POST /post",...,"layer":"l7"}`. Log: `HTTP:POST [MED] DENIED ...`.
3. `curl https://example.com` -> connection refused. Log: `NET:OPEN [MED] DENIED /usr/bin/curl(0) -> example.com:443 [reason:transparent_tcp_policy_denied]`.
4. `python3` to the allowed host -> `Permission denied`. Log names the kernel-resolved binary `/usr/local/bin/python3.13` as not allowed.

Gotchas found:
- **L7 rules default to `enforcement: audit` in 0.1.9**: violations are logged but allowed. Every inspected endpoint in our policies must set `enforcement: enforce`. Worth mentioning in the OpenShell feedback.
- 0.1.9 has no `openshell policy lint`; validation happens at `sandbox create`.
- Policy binary paths must be the kernel-resolved target (`readlink -f`), e.g. `/usr/local/bin/python3.13`, not `/usr/bin/python3`.
- `openshell sandbox create` cannot combine `--upload` with a command; pass small scripts inline.
- In this environment the supervisor needs `proxy_connect_by_hostname = true` (the agent proxy rejects CONNECT to raw IPs). Not needed on a normal host.
- Logs: `openshell logs <sandbox>` shows OCSF lines (`NET:OPEN`, `HTTP:GET/POST` with ALLOWED/DENIED). Good on-camera evidence.

## Task 3: Custom middleware sees decrypted HTTPS (2026-12-17): PASS

Service: NVIDIA `examples/supervisor-middleware-content-guard` at tag v0.1.9 (`ce58cf8`), built with `cargo build --release` (about 2 minutes; needs `protoc`). Run on `0.0.0.0:50051`. Registration: `spike/gateway-middleware.toml` appended to the gateway config (`grpc_endpoint = "http://127.0.0.1:50051"`, `allow_insecure_transport = true`); loopback works because the supervisor uses host networking. Policy: `spike/policy-middleware.yaml` (`network_middlewares` with `mode: redact`, `terms: ["prototype-secret"]`, on `httpbin.org`).

Results:
1. Request body over HTTPS: `{"note":"prototype-secret"}` reached httpbin as `{"note":"[FILTERED]"}`.
2. Response body: term sent in a header (not scanned on the way out), echoed by httpbin in the JSON response, arrived in the sandbox as `"X-Note": "[FILTERED]"`. The response hook sees decrypted HTTPS.
3. Middleware down at sandbox creation: the gateway rejects the policy (`policy middleware tcp connect error`).
4. Middleware killed while a sandbox runs: next request gets 403 `{"failure_code":"middleware_unavailable",...}` and logs `FINDING:CREATE [HIGH] "Supervisor middleware failure"`. Fail-closed.

Log lines worth showing on camera: `HTTP:POST ... [engine:supervisor-middleware] [http_event_kind:middleware_invocation http_hook_version:2]` and the HIGH finding.

Consequence: the scanner middleware plan builds on this example's 0.1.9 contract (HTTP hooks v2). It must be running before the gateway starts and before sandboxes are created.

## Task 4: Agent sandbox reaches a host service under policy and middleware (2026-12-17): PASS

Stand-in Postmaster: `python3 -m http.server 18081 --bind 0.0.0.0` on the host serving `mail.txt` ("mail body with prototype-secret inside"). Policy: `spike/policy-host-service.yaml` (`host.openshell.internal:18081`, `protocol: rest`, `enforcement: enforce`, allow `GET /mail.txt`, curl only; content-guard middleware on `host.openshell.internal`).

Results:
1. `curl http://host.openshell.internal:18081/mail.txt` -> `mail body with [FILTERED] inside`. Policy allowed, middleware redacted the response.
2. `curl http://host.openshell.internal:18081/` -> 403 (not in rules).

Notes:
- With Docker host networking, `host.openshell.internal` resolves to 127.0.0.1 (supervisor logs a warning that the trusted-gateway SSRF exemption is disabled). An exact-hostname endpoint still reaches it.
- First attempt returned 502 because the supervisor sent the local request through the environment's internet proxy. Fix: `no_proxy = "host.openshell.internal,127.0.0.1,localhost"` in `[openshell.drivers.docker]`. Only relevant where `https_proxy` is set.

Consequence: the simplified design holds. The Postmaster runs on the host next to OpenClaw; the agent sandbox reaches it at `host.openshell.internal:<port>` with GET/POST rules and the scanner middleware. No fallback needed.

## Notes toward Tasks 5 and 6 (2026-12-17)

- OpenClaw 2026.12.13 refuses to install on Node 22: "requires Node >=24.16.0 <25 || >=26.1.0". Node 26 recommended by the plugin docs; `spike/setup-env.sh` installs the latest Node 24.
- `ANTHROPIC_API_KEY` was added to the cloud environment, but environment variables only reach a session when it starts or resumes. Tasks 5 and 6 run in the next session. `spike/setup-env.sh` rebuilds Tasks 1 to 4 state in a fresh container.
- **Task 6 likely answered by the docs:** OpenClaw has a trusted plugin surface, `api.registerAgentToolResultMiddleware(...)`, that "rewrite[s] a tool result after execution and before the runtime feeds that result back into the model" (`reference/openclaw-docs/plugins_sdk-overview_host-hooks.md:364`). An installed plugin must declare `contracts.agentToolResultMiddleware` (runtime ids `agentsapi`, `codex`, `openclaw`) and be explicitly enabled. This is the hook for scanning file contents at read time; `tool_result_persist` only affects the saved transcript. Task 6 still verifies it with a real turn.
- Plugin basics (from `plugins_building-plugins.md`): TypeScript ESM, `package.json` with an `openclaw` block (`extensions`, `compat.pluginApi`), an `openclaw.plugin.json` manifest (id, contracts, `activation.onStartup`, `configSchema`), and an entry using `definePluginEntry` from `openclaw/plugin-sdk/plugin-entry`. Install with `openclaw plugins install <spec>`; publish to ClawHub.

## Next steps (handoff, 2026-12-17)

Tasks 1 to 4 pass. Tasks 5 to 7 are blocked only on the model key reaching the session: environment variables saved on the cloud environment did not reach this session after two resumes; they reach a new session.

In a new session on this repo:
1. `./spike/setup-env.sh` (rebuilds OpenShell 0.1.9 gateway, content-guard middleware, Node 24, OpenClaw 2026.12.13 + `openshell` plugin + spike config).
2. Task 5: `env -u ANTHROPIC_BASE_URL ANTHROPIC_API_KEY="$ANTH_API_KEY" PATH=/opt/node24/bin:$PATH openclaw agent --local --agent main -m "Run uname -a and then curl -s https://example.com, report both results"`. Expect: uname output from the sandbox, curl denied by policy, `openclaw sandbox list` shows the sandbox. Also try `from: "openclaw"` once and record the result.
3. Task 6: probe plugin using `api.registerAgentToolResultMiddleware` (manifest `contracts.agentToolResultMiddleware: ["openclaw"]`, explicitly enabled) that rewrites `FUSEWALL-PROBE-7731` to `[SCANNED]` in `read` results; ask the agent to quote the planted file.
4. Task 7: summary table, then write Plans 2 to 6.

## Task 5: OpenClaw agent turn with tools in an OpenShell sandbox (2026-12-17): PASS

Model: OpenAI `gpt-5.4-mini` (key as a network secret for `api.openai.com`; OpenClaw run with `OPENAI_API_KEY=proxy-injected`). Anthropic keys cannot be network secrets in this environment and env vars did not reach the session.
Command: `openclaw agent --local --model openai/gpt-5.4-mini -m "...run uname -a and curl https://example.com..."` with config `spike/openclaw-patch.json5` (sandbox mode all, backend openshell, scope session, workspaceAccess rw; plugin `from: fusewall-spike-agent:0`, mode mirror, policy `/etc/fusewall/policy-spike.yaml`).

Results:
- OpenClaw created OpenShell sandbox `oc-2yz3qjgbe7qy8wjp`; `openclaw sandbox list` shows it with session `agent:main:main:...`.
- `uname -a` returned the sandbox container hostname, not the host's.
- `curl https://example.com` failed (000, exit 7). OpenShell log: `NET:OPEN [MED] DENIED /usr/bin/curl(0) -> example.com:443 [reason:transparent_tcp_policy_denied]`.
- Default `from: "openclaw"` fails on 0.1.9: `ImagePullFailed ... 404`. Users must set `from` to a real image. Our plugin ships or documents one.

Install notes: npm 11 skips install scripts by default; install OpenClaw with `--allow-scripts=@google/genai,esbuild,protobufjs,openclaw`.
