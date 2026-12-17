# Plan 5: `clamclaw` as an OpenClaw plugin (scanning hooks + lightweight OpenFused Postmaster)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `openclaw plugins install clamclaw` gives an agent a signed, age-encrypted mailbox compatible with OpenFused, scans every mail and every tool result for prompt injection before the model sees it, and runs alongside the existing `@openclaw/openshell-sandbox` plugin so the agent's tools stay inside OpenShell with no network.

**Architecture:** The existing `clamclaw` npm package becomes a native OpenClaw plugin (manifest + `openclaw` package block + compiled `definePluginEntry` entry). Four registrations: a tool-result middleware (scan all tool output), a `before_prompt_build` hook (one-line inbox notice), an `after_tool_call` hook (pick up `outbox/` files and send them), and a background service (the Postmaster HTTP listener). Mail reaches the agent as markdown files in its workspace `inbox/`; replies leave as files in `outbox/`. The OpenShell sandbox needs no network at all.

**Tech Stack:** OpenClaw 2026.12.13 plugin SDK, Node 24, `node:crypto` (Ed25519), `age-encryption` 0.3.1, `node:http`, existing clamclaw engine, OpenShell 0.1.9 via `@openclaw/openshell-sandbox` 2026.12.13.

**Spec:** `docs/superpowers/specs/2026-12-17-clamclaw-design.md`

## Global Constraints

- **OpenFused wire compatibility** (read from `velinxs/openfused` `rust-port/src/crypto.rs` and `server.rs`): `SignedMessage = { from, timestamp (RFC 3339), message, signature, publicKey, encryptionKey?, encrypted }`; signature = base64 Ed25519 over `` `${from}\n${timestamp}\n${message}` ``; `publicKey` = hex of the 32-byte Ed25519 key; encrypt-then-sign, `message` = base64 of binary (not armored) age ciphertext; keys in `<store>/.keys/{private.key, public.key}` (hex) and `{age.key, age.pub}`; `POST /inbox` verifies the signature, rejects timestamps more than 600 s from now, returns 201; body cap 1 MiB.
- Dropped from OpenFused: SSH/rsync, DNS registry, subscribe/broadcast, WASM, MCP server, watch daemon, outbox pull (`GET /outbox`).
- No LLM in the Postmaster. Mail never wakes the model.
- Postmaster listens on `127.0.0.1:8443` by default (configurable port and bind address). TLS is terminated in front (named Cloudflare tunnel or reverse proxy), as OpenFused does.
- Scan policy: mail from peers not marked `trusted` uses strict mode; trusted peers and tool results use rules only.
- Mailbox store (keys, raw messages, quarantine) lives outside the agent workspace, default `~/.openclaw/clamclaw/`. The workspace holds only rendered `inbox/*.md` views and the agent's `outbox/`.
- Plugin ships compiled JS (`dist/`); manifest declares `contracts.agentToolResultMiddleware: ["openclaw"]`; install needs `--accept-capabilities`.

## Review Focus

1. Replayed or forged mail: bad signature 403, stale timestamp 403, same signature twice 409. Task 2.
2. Mail that is malicious after decryption: never written to `inbox/`, stored in quarantine with its report, notice counts it. Task 2.
3. Agent writes into `inbox/` from the sandbox (mirror sync-back): the Postmaster rewrites views from its own store and never trusts workspace `inbox/` content. Task 3.
4. Outbox file addressed to an unknown peer or containing an exfiltration hit: not sent, moved to quarantine, agent told on next turn. Task 3.
5. Plugin loads with the OpenShell plugin also enabled and no Postmaster config: scanning hooks still work, Postmaster stays off. Task 3.

---

### Task 1: Wire format (`src/mail/wire.ts`)

**Interfaces:** `type SignedMessage`; `generateKeys(storeDir): Promise<{ publicKey: string; encryptionKey: string }>` (OpenFused `.keys/` layout, 0600 on private files); `loadKeys(storeDir)`; `signMessage(keys, from, text): SignedMessage`; `signAndEncrypt(keys, from, text, recipientAgeKey): Promise<SignedMessage>`; `verifyMessage(m): boolean`; `decryptMessage(keys, m): Promise<string>`; `fingerprint(publicKeyHex): string` (first 8 hex of SHA-256, uppercase, like OpenFused's short fingerprint).

- [ ] Tests: sign/verify round trip; tampered `message`, `from`, or `timestamp` fails; encrypt/decrypt round trip; signature covers the base64 ciphertext; key files match the OpenFused layout. Then implement, pass, commit.

### Task 2: Postmaster service (`src/mail/postmaster.ts`)

**Interfaces:** `startPostmaster(opts: { name, storeDir, workspaceDir, port, bind, engine, peers: Peer[] }): Promise<{ port; close() }>` where `Peer = { name, publicKey, encryptionKey, endpoint?, trusted? }`. Routes: `POST /inbox` (and `/inbox/{name}`), `GET /config` (id, name, publicKey, encryptionKey; OpenFused format), `GET /profile` (text). On accepted mail: store raw JSON in `<store>/inbox/`, decrypt, scan (strict unless trusted), then render `<workspace>/inbox/<ts>-<from>.md` with a header (`from`, `verified`, `trusted`, `verdict`) or move to `<store>/quarantine/` with the report.

- [ ] Tests: valid signed+encrypted mail from a known peer lands in `inbox/` as markdown; unknown sender accepted but marked untrusted and scanned strict; bad signature 403; stale timestamp 403; duplicate signature 409; malicious body quarantined and not rendered; 1 MiB cap gives 413. Then implement, pass, commit.

### Task 3: Plugin entry and hooks (`src/plugin.ts`, `openclaw.plugin.json`, `package.json`)

**Interfaces:** Plugin id `clamclaw`. Config schema: `{ postmaster?: { enabled: boolean, name: string, port?: number, bind?: string, storeDir?: string, peers?: Peer[] } }`. Registrations:
- `registerAgentToolResultMiddleware` (no matcher): scan the text parts of every tool result, rules only; on `malicious` replace the text with `[clamclaw: blocked <rule ids>]`; on `suspicious` prefix a one-line warning.
- `before_prompt_build`: `appendContext` with `clamclaw: N new messages in inbox/ (scanned), M quarantined` only when counts changed since the last notice.
- `after_tool_call`: when `<workspace>/outbox/` has new `*.md` files, each with front matter `to: <peer>` or `to: [peer, peer, ...]` (newsletter fan-out: one signed, encrypted copy per recipient, no subscription registry): scan rules-only (exfil rules), sign+encrypt to the peer's key, `POST` to the peer's `endpoint/inbox`, move to `outbox/.sent/`; failures and flags move to `<store>/quarantine/outbox/` and feed the next notice.
- `registerService({ id: "clamclaw-postmaster" })`: start/stop the Postmaster when `postmaster.enabled`.

- [ ] Tests with OpenClaw's plugin test helpers where available, else direct calls of the registered handlers: tool-result rewrite on a BAD string; clean result untouched; notice only on change; outbox send to a stub peer; outbox to unknown peer quarantined; Postmaster off when not configured. Then `tsc`, `openclaw plugins install ./clamclaw --force --accept-capabilities`, `openclaw plugins inspect clamclaw` shows enabled, commit.

### Task 4: OpenShell setup and end-to-end proof

**Files:** `clamclaw/openshell/policy.yaml` (default filesystem, no `network_policies`: the agent sandbox has no network), `clamclaw/openshell/agent-image/Dockerfile`, `clamclaw/openshell/e2e.sh`, `clamclaw/README.md` (install and config).

- [ ] Build `velinxs/openfused` (`openfused serve` + `openfuse` CLI) as the external peer. Exchange keys both ways via `GET /profile` and `openfuse key import`.
- [ ] Expected: OpenFused peer sends signed encrypted mail; it appears in the agent workspace `inbox/`; next agent turn shows the notice; agent (tools in OpenShell) reads it and writes a reply in `outbox/`; reply arrives in the OpenFused peer's inbox and verifies there.
- [ ] Expected: an injected mail is quarantined; a mail crafted to pass the scanner that tells the agent to `curl` data out is blocked by OpenShell (`NET:OPEN DENIED` in `openshell logs`).
- [ ] Record results in `docs/spike/FINDINGS.md`, commit.
