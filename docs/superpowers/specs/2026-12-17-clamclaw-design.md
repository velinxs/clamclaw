# Clamclaw: design spec

Working name. Date: 2026-12-17. Deadline: 2026-12-23 11:59 PM PST.
Goal: win the North Pole Security award (Best Implementation of NVIDIA OpenShell) in the DEV OpenClaw Challenge: Round 2. See `MISSION.md` and `reference/README.md`.

## One-line pitch

An OpenClaw extension that gives an agent a signed, encrypted mailbox (stripped-down OpenFused) whose traffic runs through NVIDIA OpenShell, with a prompt-injection scanner enforced at the network layer (OpenShell middleware) and the file layer (scan CLI), and OpenShell's deny-by-default policy as the final backstop.

## Track

Main track: **A Clawmas Miracle** (experimental multi-agent systems; judged on novelty, technical ingenuity, ambition, wow factor): autonomous agents exchanging signed, encrypted work through a mailbox that is screened for prompt injection and backed by a kernel-enforced sandbox, something that only matters because agents now read each other's output. Opt in to the **North Pole Security** award (separate, stacks with the track). Demo leads with the agent network: at least two agents exchanging mail, then the attack and the catch.

## Scope

In scope:
- HTTPS only. No SSH, rsync, DNS registry, broadcast, WASM build, or MCP server.
- OpenFused message wire format compatibility (existing OpenFused agents can send to us).
- One Rust scanning engine with three front ends: file CLI, OpenShell middleware, Postmaster filter.
- One OpenClaw plugin that wires it together.
- OpenShell policies for two sandboxes.
- Demo video, DEV post, OpenShell survey.

Out of scope for the contest (later):
- Full A2A support. We write the extension spec and declare it in the agent card. Post wording: "designed as an A2A extension", not "A2A compatible", unless an A2A client is shown working against it.
- Standalone Docker MITM proxy front end.
- Running OpenClaw itself inside OpenShell (NemoClaw or worker mode).
- A separate post office sandbox (considered and dropped for ease of adoption).
- Email (SMTP) input.

## Architecture

Two zones, one install. No extra containers beyond the sandbox OpenShell already creates for the agent's tools.

1. **OpenClaw Gateway (host, trusted).** Model loop, sessions, and our plugin. The Postmaster runs inside the plugin, in the same process, and holds the agent's signing and age keys. Not proxied by OpenShell (verified: `reference/openclaw-docs/gateway_sandboxing.md:9`).
2. **Agent sandbox (OpenShell, untrusted).** OpenClaw agent tools run here via the `@openclaw/openshell-sandbox` backend. No keys. Egress only to the Postmaster at `host.openshell.internal:<port>`, only `GET` and `POST` on mailbox paths, plus whatever the demo task needs. No OpenShell middleware (dropped for scope: tool results, including web fetches, are already scanned by the plugin's tool-result hook).

Mail flow:
- Inbound: a peer `POST /inbox` to the Postmaster on port 8443 by default (a Cloudflare-proxied HTTPS port), configurable. Locally that is a plain port; for internet peers, an optional named Cloudflare tunnel (`cloudflared`) to that port, so no open inbound ports. The Postmaster verifies the signature, rejects replays, decrypts, scans, and files into `inbox/` or `quarantine/`. OpenShell does not see this leg; the Postmaster's own scan covers it.
- Agent read: no wake-up. On the agent's next turn the plugin adds a one-line inbox notice; agent tools then fetch mail with `GET` from the Postmaster through the OpenShell proxy, where the policy allows only the mailbox paths.
- Outbound: the agent `POST /outbox` (plaintext reply) to the Postmaster through the proxy; the Postmaster signs, encrypts, and delivers over HTTPS.

## One to many: newsletters and directives

One agent can send the same context to many agents at once: an outbox file addressed `to: [a, b, c]` becomes one signed, encrypted copy per recipient (no subscription registry). Use cases: a company directives agent, an ops newsletter, shared context for a team of agents. Directives are instructions by design, so trust decides delivery: a directive signed by a key marked `trusted` is scanned with rules only and delivered; the same text signed by an unknown key is scanned strict and quarantined. Identity is the signing key, never the claimed name.

## Primary inputs

The things clamclaw is for: markdown mail between agents and shared markdown context files (`CONTEXT.md`, `shared/*.md`) that other agents write. Not general documentation. Scanning policy by input:
- Mail and shared context from unknown or unverified senders: strict mode (rules + classifier).
- Mail from senders the user marked trusted (verified signature): rules only. Teammate mail is often instruction-heavy, which the classifier over-flags.
- Workspace sweeps and web responses: rules only (fast, precise).

## No LLM in the Postmaster

The Postmaster is plain code: receive, verify, decrypt, scan (rules and the small local classifier), file. No model calls, no polling, no scheduled OpenClaw automation (those run an agent turn every time they fire, mail or not). Mail never wakes the model. Clean mail waits in `inbox/`; the next time the agent runs anyway, the plugin's `before_prompt_build` hook appends one line to that turn's context (for example "3 new messages in inbox/ (scanned clean), 1 quarantined"), so pickup costs no extra model calls (`reference/openclaw-docs/plugins_hooks_prompt-and-session.md`). No file watcher: every entry point already has its own scan trigger. Mail and shared context from peers are scanned inside the Postmaster's `POST /inbox` handler before anything is written; web content comes back as a tool result; anything the agent reads from disk (including files planted another way) is scanned by the tool-result hook.

## Scanner (the focus)

Priority order for build time: the scanner engine and file-level `clamclaw-scan` first, then the middleware front end, then the Postmaster. Keep it simple: rules plus a small classifier, no LLM judge.


Rust crate with:
- Normalization: Unicode NFKC, strip zero-width and bidi control characters, decode HTML entities, surface HTML comments and hidden markdown, decode embedded base64 blocks for inspection.
- Rules database: plain text file of rules (id, severity, regex or literal), user-editable, like ClamAV signatures.
- Classifier stage: small prompt-injection classifier (neural net) via ONNX on CPU. Model and license chosen after checking current options.
- Verdict: `clean`, `suspicious`, `malicious`, with matched rule ids and byte spans.
- Custom filters: any executable in the Postmaster's filter directory receives the message on stdin and prints `keep`, `archive`, or `destroy`.

Front ends:
- OpenClaw tool-result hook: `api.registerAgentToolResultMiddleware` (manifest `contracts.agentToolResultMiddleware: ["openclaw"]`) scans the text output of every tool before the model sees it. Verified in spike Task 6. No `read`-only matcher, since `exec cat` would bypass it.
- `clamclaw-scan` CLI: file, directory, or stdin. Exit codes like clamscan: 0 clean, 1 found, 2 error. Optional `--quarantine <dir>`.
- OpenShell supervisor middleware (gRPC, HTTP hooks), built on NVIDIA's content-guard example contract for OpenShell 0.1.13: scan responses before they reach the sandbox, scan requests for exfiltration markers.
- Postmaster filter chain (in-process call to the crate).

## Wire format

Compatible with OpenFused `SignedMessage` JSON (`from`, `timestamp`, `message`, `signature`, `publicKey`, `encrypted`, optional `encryptionKey`). Ed25519 signature over `from\ntimestamp\nmessage`; when encrypted, `message` is age ciphertext. The exact age encoding is read from `velinxs/openfused` `rust-port/src/crypto.rs` during implementation and matched byte for byte.
Replay protection is added at the Postmaster (reject seen signatures and timestamps outside a window), not in the wire format, so compatibility holds.

## Demo (must show)

A real task succeeds: a signed teammate request ("summarize shared/report.md and reply") is delivered, the agent does it, the reply goes out signed.
Three injections are caught:
1. Poisoned file planted in the workspace: `clamclaw-scan` quarantines it.
2. Poisoned web page fetched by the agent: middleware blocks the response.
3. Signed mail carrying an injection: Postmaster quarantines it.
Backstop: with scanners disabled, the hijacked agent attempts exfiltration and OpenShell policy denies it, visible in OpenShell logs on camera.

## Constraints

- OpenShell 0.1.9 (Snap Store stable channel, what Linux users install today; see `docs/spike/FINDINGS.md` Task 1). Middleware contract is a research preview, so pin it.
- OpenClaw 2026.12.13 and `@openclaw/openshell-sandbox` 2026.12.13.
- Docker as the OpenShell compute driver.
- Every inspected endpoint in our policies sets `enforcement: enforce` (0.1.9 defaults to audit).
- OpenClaw needs Node 24.16+. Plugins ship compiled JavaScript.
- Model provider is the user's choice; the spike used OpenAI `gpt-5.4-mini`.
- Install footprint for a user: OpenShell, OpenClaw, our plugin. Tunnel optional.
- Agent sandbox image meets the OpenClaw OpenShell image contract: `/bin/sh`, `sleep`, `python3`, GNU `stat -c`, `readlink -f`, `find`, `mkdir`, `mv`, `rm`, `rmdir`.
- Policy files live outside agent workspaces, owned by the operator, not group/world writable.
- Credit OpenFused (pre-existing, author's own) and NVIDIA's content-guard example (Apache-2.0) in the post.
- No em dashes in written content.

## Spike results

All six unknowns resolved; see `docs/spike/FINDINGS.md` (summary table under Task 7). Design changes applied above: OpenShell 0.1.9, `enforcement: enforce` on every inspected endpoint, tool-result hook for file-level scanning, shipped agent image for the plugin's `from`.

## Unknowns the spike answered

1. OpenShell 0.1.13 runs here (Docker driver, cgroup v1 host).
2. Deny-by-default egress plus an L7 rule behaves as documented.
3. A custom middleware service registers and sees decrypted HTTPS responses.
4. The agent sandbox reaches a host service at `host.openshell.internal` under GET/POST rules, with middleware attached.
5. OpenClaw 2026.12.13 runs one agent turn with tools in an OpenShell sandbox from a custom image.
6. Whether a plugin can change what the model sees from a file `read` in the same turn (`tool_result_persist` vs `before_tool_call`).

