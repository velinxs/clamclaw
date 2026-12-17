# Reference library

Copies of everything read for this project, fetched 2026-12-17. Docs drift, so re-fetch before relying on version numbers.

## devto/
- `challenge-page.md`: the challenge landing page, stripped, plus the decoded submission template
- `launch-post.md`: DEV launch post (raw markdown via DEV API). No comments yet at fetch time.
- `openclaw-2026-12-16-contest-rules.md`: contest-specific rules (binding text)
- `official-hackathon-rules.md`: MLH general contest rules (win on conflict)
- `openshell-feedback-survey.md`: survey questions (submission required for the Spark, answers optional)

## nvidia-openshell/
NVIDIA OpenShell docs, v0.1.13 (latest at fetch). Kubernetes pages skipped. `_index-llms.txt` lists every page.
Most relevant: `how-it-works_policies_*`, `extensibility_supervisor-middleware*`, `extensibility_gateway-interceptors.md`, `how-it-works_providers_overview.md`, `security_best-practices.md`, `tutorials_first-network-policy.md`, `upgrade_0-1-0.md`.

## openclaw-docs/
Curated OpenClaw docs: sandboxing, OpenShell backend, security, multi-agent, bindings, plugin SDK, hooks. `_index-llms.txt` lists the full site.

## Key findings (observed in the docs or plugin source)

1. **Policy shape.** OpenShell policy = filesystem (Landlock, fixed at start), process user (fixed at creation), `network_policies` (per binary + destination, L7 request rules, changeable at runtime), `network_middlewares` (changeable at runtime). Deny by default.
2. **Per-sandbox runtime changes.** `openshell policy set <sandbox> --policy file.yaml --wait` and `openshell policy update` change network rules and middleware on one running sandbox. Revisions are kept and can be rolled back.
3. **OpenClaw plugin passes one policy to all sandboxes.** Confirmed in `extensions/openshell/src/backend.ts` (openclaw/openclaw @ a8639f8, 2026-12-16): one `--policy` at create. Per-agent policy would have to be applied after creation via `openshell policy set` on each sandbox.
4. **Supervisor middleware.** A gRPC service OpenShell calls on allowed traffic: HTTP request (before credentials injected), HTTP response (before the agent sees it), outgoing WebSocket text. It can allow, deny or rewrite. Fails closed. Built-in `openshell/regex` is a demo-only `sk-` redactor. NVIDIA ships a "content guard" example service. This is where a prompt-injection scanner would plug in at the OpenShell layer.
5. **Version risk.** OpenShell 0.1.0 had breaking changes: no in-place upgrade from 0.0.x, bare image aliases removed, `sandbox create --from` no longer builds Dockerfiles, managed inference routes removed. The OpenClaw plugin defaults to `from: "openclaw"`. Its e2e test builds a custom image tag instead. Untested: whether the default works on 0.1.13. Spike this first.
6. **OpenClaw routing.** Agent bindings route inbound messages to agents by channel, account, peer, guild, team or role. Bindings pick the agent, they are not access control. Plugin hook `before_dispatch` sees inbound messages before the model and can claim them; `message_received` observes sender and content.
7. **Rules.** Survey must be submitted by end of entry period (Dec 23, 11:59 PM PST). Pre-existing work and third-party code must be disclosed and credited. Entries must be built for this contest.
8. **SSH/raw TCP is not inspectable.** Per-request (L7) rules need `protocol: rest`. Middleware cannot inspect raw TCP or unsupported tunnels and refuses them when fail-closed. Message transport must be HTTPS for the scanner to see it.

## Prior art found (web search, 2026-12-17, snippets only, not code-reviewed)

- OpenClaw has per-sender tool policies since 2026.5.12 (allow/deny/approval by channel-scoped sender key): https://openclawai.io/blog/ai-agent-tool-policies-sender-scoped-permissions
- Community `trust-gate` plugin tags inbound senders principal/friend/interloper: https://gh.r-mj.com/openclaw-contrib/trust-gate-plugin
- OpenClaw docs: one trust boundary per gateway; split mixed-trust users across gateways or OS users: `openclaw-docs/gateway_security_trust-model.md`
- A2A v1.0 signs Agent Cards (JWS) but has no per-message signing; IETF individual draft OpenA2A AIP proposes Ed25519 per agent: https://www.ietf.org/archive/id/draft-fane-opena2a-aip-03.html ; AWS recommends message-level signing on top of A2A: https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentsec06-bp01.html
- Inbound prompt-injection filter plugins on ClawHub: Jerith Guard, Guardrail Bridge, SentiClaw, Agent Guard, channel-guard, Provenance Guard.
- Not found: anything mapping sender identity to OpenShell sandbox policy, or a prompt-injection scanner running as OpenShell middleware.
- A2A v1.0: `contextId` is an opaque id grouping tasks/messages; each agent keeps its own state. Parts are unified (`text`, `raw`, `url`, `data`). No shared context store. Extensions are declared in the agent card (`capabilities.extensions`). Source: Context7 `/a2aproject/a2a` (spec + whats-new-v1).
- A2A message-level encryption proposals (IETF individual drafts, unadopted): MLS-based https://datatracker.ietf.org/doc/draft-chapman-a2a-mls/ ; encrypted task capsules https://datatracker.ietf.org/doc/draft-atakora-sadp-protocol/
- A2A on serverless: official `@a2a-js/sdk` client avoids gRPC for Workers compatibility; community fork `@drew-foxall/a2a-js-sdk` claims native Workers support (unverified).
- OpenFused's own A2A facade (`rust-port/src/server.rs`): agent card, message/send, stream, tasks, artifacts behind a bearer token. No signing or age encryption on that path; those only apply to `/inbox`. Part validation checks text/data/file fields, which looks pre-v1.0 (unverified against v1.0 clients).
- A2A extension governance: anyone can define an extension under their own URI (spec hosted at the URI, w3id.org suggested). Official/experimental extensions live in `a2aproject` as `ext-{name}` / `experimental-ext-{name}` repos with `https://a2a-protocol.org/extensions/` URIs, via a propose/promote lifecycle. Source: a2aproject/a2a `docs/topics/extensions.md`, `docs/topics/extension-and-binding-governance.md`.
- Official A2A CLI (`a2a`, from a2aproject/a2a-cli, built on the Go SDK, speaks A2A v1.0, announced 2026-10-01): `a2a card get <url>`, `a2a send -a <url> "msg"`, `--stream`. JSON output, predictable exit codes. Pitched for scripts, CI and coding agents calling it as a tool. Client only. Source: https://a2a-protocol.org/latest/blog/2026/10/01/introducing-a2a-cli/
- A2A + email: no official email/SMTP extension or binding found. Core bindings are JSON-RPC, gRPC, HTTP+JSON. A custom binding must support every core operation (incl. streaming and push notifications) and preserve the data model (`docs/topics/custom-protocol-bindings.md`). Third-party agent-mail projects: AAMP by larksuite (mailbox-native agent protocol over SMTP/JMAP, tagged a2a): https://awesome.ecosyste.ms/projects/github.com%2Flarksuite%2Faamp ; mailmesh by plexital: Python library over real email (SMTP/IMAP or Resend API), JSON-LD structured email per IETF draft-ietf-sml-structured-email, A2A-style AgentCard, MCP server, identity leans on DKIM. PyPI 0.2.1, all releases 2026-04-30; GitHub repo returns 404 as of 2026-12-17. Source: https://pypi.org/project/mailmesh/ . AAMP snippet only, not reviewed.

## NVIDIA content-guard middleware example (Rust template)

Saved in `nvidia-openshell/example-content-guard/` (README, policy.yaml, Cargo.toml, src listing) from ai-openshell/openshell @ 5685bf4, `examples/supervisor-middleware-content-guard`, Apache-2.0. Rust gRPC service implementing HTTP request/response hooks and WebSocket checks. Its README says it is a literal-match demo, "not a complete or reliable content guard", and does not handle encodings, normalization or adversarial input. That gap is what a real prompt-injection middleware would fill.

## LLM firewall / proxy prior art (web search snippets, not reviewed)

llm-fw (HTTP proxy, ONNX classifier + Ollama judge) https://github.com/PIsberg/llm-fw ; Airlock (AGPL, LLM API + MCP inspection proxy, early) https://github.com/bdhobson/airlock ; Pipelock (Go, HTTP egress + MCP scanning) https://dev.to/luckypipewrench/what-is-an-agent-firewall-hb6 ; InferenceWall (Rust heuristics, Python SDK, reverse proxy WIP) https://dev.to/uzy1bit/we-built-a-firewall-for-llm-apps-4e2c ; Armorer Guard (Rust MCP proxy, PolyForm Noncommercial) https://dev.to/armorer_labs/i-built-a-local-rust-mcp-security-proxy-for-ai-agents-21lm ; Cloudflare Firewall for AI https://blog.cloudflare.com/block-unsafe-llm-prompts-with-firewall-for-ai/ . None found running as OpenShell middleware.

## nvidia-nemoclaw/ (NemoClaw docs v0, fetched 2026-12-17)

Key pages saved: about (overview, how-it-works, ecosystem), get-started (quickstart, prerequisites), messaging-channels (choose, manage).

**Two ways to combine OpenClaw and OpenShell (verified in docs):**
1. **OpenClaw OpenShell plugin** (what the challenge guide links): "The Gateway process always stays on the host; only tool execution moves into the sandbox when enabled" (`openclaw-docs/gateway_sandboxing.md:9`). OpenShell proxies only the agent's tool traffic. Gateway traffic (model API, chat channels, plugins, inbound HTTP) does not pass through OpenShell.
2. **NVIDIA NemoClaw**: the whole agent runtime runs inside an OpenShell sandbox, including a NemoClaw TypeScript plugin "that runs inside the sandbox". Inference is routed through the OpenShell gateway; provider and channel credentials stay in OpenShell and are substituted at egress. Chat channels connect out from the sandbox through the proxy; webhook channels (Teams, Google Chat) need a public webhook forwarded into the sandbox (cloudflared + OpenShell forward). Requires Docker (default) or rootless Podman, Node 22.19+. The external-gateway blueprint runner mentions OpenShell 0.0.116; which OpenShell version NemoClaw installs by default is not yet checked.
