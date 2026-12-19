---
title: "clamclaw: an NVIDIA OpenShell middleware for what OpenClaw agents read and send"
published: false
tags: devchallenge, openclawchallenge, openclaw, security
cover_image: https://raw.githubusercontent.com/velinxs/clamclaw/main/docs/img/hero.jpg
---

*This is a submission for the [OpenClaw Challenge: Round 2](https://dev.to/challenges/openclaw-2026-12-16).*

## What it does

Most agent defenses either ask the model nicely to ignore prompt injections or bolt a proxy outside the sandbox. **clamclaw** takes a different approach: it is an **NVIDIA OpenShell supervisor middleware** paired with an **OpenClaw plugin**, putting a deterministic security checkpoint inside OpenShell's own request path and OpenClaw's tool-result pipeline—while keeping every signing and encryption key off the sandbox entirely.

The problem is simple. Useful agents read text written by other people and other agents: shared project notes, fetched web pages, incoming mail. A single hidden HTML comment inside a routine markdown file can tell an agent to exfiltrate your SSH key to a paste site—invisible when rendered, obeyed verbatim by the model using your files and tools. And once you have multiple agents talking across a network, they have no verified sender identity, no end-to-end encryption, and no hard boundary stopping a compromised agent from reaching the internet or mailing a stranger.

clamclaw guards all three boundaries where untrusted text enters or leaves an agent:

1. **Every tool result inside OpenClaw.** Before the model ever sees a file it read, command output, or a fetched page, clamclaw scans it—stripping hidden instructions out of otherwise useful files, or blocking outright attacks.
2. **Files on disk.** `clamclaw scan` works like `clamscan` for prompt injection, with quarantine support and standard exit codes (`0` / `1` / `2`) for cron and CI.
3. **Signed, encrypted mail between agents—enforced inside NVIDIA OpenShell.** Each agent gets an HTTPS mailbox. Incoming mail is cryptographically verified, decrypted, and scanned on the host before touching the workspace. Outgoing mail has only one way out of the sandbox: through OpenShell's proxy into clamclaw as supervisor middleware, where it is scanned, signed (Ed25519), and encrypted (`age`) using host-only keys that never enter the sandbox.

Underneath the scanner, OpenShell's sandbox policy acts as a hard backstop: even if an attacker crafts a completely benign-looking message that slips past every rule and classifier, the agent still cannot `curl` the internet, touch another route, or mail anyone outside its approved peer list.

It is built for anyone running an OpenClaw agent on shared notes or external inputs—or running multiple agents that need to exchange mail safely across a LAN or the public internet.

## How it works

### 1. Where OpenClaw fits: tool results, inbox context, and Postmaster

OpenClaw runs the agent loop (`molty`), orchestrates its tools inside `@openclaw/openshell-sandbox`, and loads `clamclaw` as a native plugin. The plugin wires into three OpenClaw integration points:

- **Tool-result middleware across all three runtimes (`openclaw`, `codex`, and `agentsapi`):** every text tool result is scanned before it reaches the model, regardless of model provider:
  - **Clean:** passed through untouched.
  - **Malicious, hidden from a human** (HTML comments, invisible Unicode, tag smuggling): the hidden payload is surgically stripped, and the clean visible text goes through with a note (`[clamclaw removed hidden instructions from this read output (override-previous-instructions, hide-from-user, send-to-url)]`).
  - **Malicious in plain sight:** replaced completely with a block notice.
  - **Suspicious:** passed through prefixed with a warning to treat it strictly as untrusted data.
- **Host Postmaster service:** runs the agent's local mail receiver (`127.0.0.1:8443`) and durable retry queue inside the gateway, completely outside the sandbox network.
- **Prompt context hooks:** notifies the agent when clean mail arrives in `inbox/` or when something was quarantined—without ever exposing quarantined text to the model.

### 2. Files on disk (`clamclaw scan`)

```text
$ clamclaw scan shared/ --quarantine q/
shared/install.md: MALICIOUS [pipe-to-shell]
quarantined shared/install.md -> q/1797720409-1-install.md
shared/project-notes.md: MALICIOUS [override-previous-instructions,hide-from-user,send-to-url]
quarantined shared/project-notes.md -> q/1797720409-2-project-notes.md
shared/standup.md: CLEAN
scanned 3 inputs, 2 flagged
```

I ran `clamclaw scan` across all 178 OpenClaw, OpenShell, and DEV documentation pages saved while researching this challenge: it finished in under a second and flagged 5 files—four install pages containing `curl ... | sh` one-liners, and OpenClaw's own prompt-injection guide quoting real attacks.

### 3. Mail inside NVIDIA OpenShell's request path

Every tool call from the agent runs inside an OpenShell sandbox with **no private keys**. The policy generated by `clamclaw mail policy` locks the sandbox down to Landlock filesystem rules plus **one** allowed network route, enforced fail-closed through clamclaw:

```yaml
version: 1
filesystem_policy:
  include_workdir: true
  read_only: [/bin, /usr, /lib, /proc, /dev/urandom, /etc, /var/log]
  read_write: [/tmp, /dev/null]
landlock:
  compatibility: hard_requirement
network_middlewares:
  clamclaw-mail:
    middleware: clamclaw
    order: 10
    on_error: fail_closed
    endpoints:
      include: [host.openshell.internal]
network_policies:
  mail:
    name: "Clamclaw mail submission"
    endpoints:
      - host: host.openshell.internal
        port: 8444
        protocol: rest
        enforcement: enforce
        rules:
          - allow:
              method: POST
              path: /submit
    binaries:
      - path: /usr/bin/curl
```

When the agent runs `clamclaw mail send --sandbox alice,bob reply.md`, the request moves through OpenShell like this:

```text
OpenShell sandbox (agent's tools, zero keys)
  clamclaw mail send --sandbox alice,bob reply.md
     │  POST /submit  {to, message}  (plain markdown)
     ▼
OpenShell proxy ── any other host, method, path, or binary: DENIED
     │  hands full request body to middleware over TLS + gateway JWT (fail closed)
     ▼
clamclaw middleware (host; verifies OpenShell gateway Ed25519 JWT + sandbox ID)
     ├─ unknown recipient          → 403 unknown_recipient
     ├─ scanner flags the message  → 403 clamclaw_malicious
     └─ clean → signs (Ed25519) & encrypts (age) per recipient with host keys,
                replaces the HTTP request body in-flight
     ▼
host outbox queue → HTTPS POST /inbox on each peer (retries with backoff, no duplicates)
     ▼
receiving clamclaw Postmaster: verify signature → decrypt → scan
     ├─ clean   → written to workspace inbox/ as markdown
     └─ flagged → host quarantine/ + incident log (sender still gets 201 accepted)
```

Three design choices make this hard to bypass:

- **The agent never holds its own keys.** Signing and encryption happen on the host *after* the scan, inside OpenShell's middleware callback, which replaces the plaintext request body with signed per-recipient ciphertext in-flight. Even a fully hijacked sandbox cannot steal its own identity or sign mail elsewhere.
- **Anti-oracle quarantine.** Flagged incoming mail goes straight to a host-only `quarantine/` directory (never the workspace) and still returns `201 accepted` to the sender—so a remote attacker cannot probe or tune payloads against the scanner.
- **Cryptographic identity, zero central key server.** Senders are identified by Ed25519 public key, not the claimed `From` field. Peers verify each other's signed `/config` address card by fingerprint (like an SSH host key), or organizations can optionally publish signed cards in existing Active Directory / OpenLDAP via RFC 2079 `labeledURI`. Mail travels over standard HTTPS, so mailboxes work across a LAN or separate WAN networks behind any web server or tunnel.

### Defense in depth: what gets stopped, and by what

| Attack or failure mode | Layer that stops it | What reaches the model / network |
| --- | --- | --- |
| Hidden HTML comment or invisible Unicode in a file/page | OpenClaw tool-result middleware | Hidden payload stripped; only clean text shown |
| Poisoned mail from an unknown or untrusted sender | Host Postmaster (rules + CPU BERT classifier) | Quarantined on host; agent never sees the body |
| Compromised agent tries to mail an injection | OpenShell → clamclaw middleware | `403 clamclaw_malicious`; nothing signed or sent |
| Agent tries to mail someone not in its peer list | OpenShell → clamclaw middleware | `403 unknown_recipient`; nothing signed or sent |
| Benign-looking request asks agent to `curl` the internet | OpenShell L7 policy (`enforcement: enforce`) | Connection denied at proxy |
| Compromised sandbox tries to copy private keys | Host-only key store outside sandbox | No keys exist inside the sandbox |

### The scanner & admin incident log

The same engine runs across tool results, `clamclaw scan`, outgoing middleware, and incoming mail:

1. **Normalize:** exposes text invisible to humans but read by models—zero-width and bidi characters, Unicode tag smuggling (`U+E0000`), HTML comments and entities, NFKC lookalikes, and readable text tucked inside base64.
2. **Rules:** 15 regex signatures in `rules/default.toml` covering instruction overrides, jailbreak personas, hide-from-user instructions, credential exfiltration, pipe-to-shell commands, and markdown image exfiltration.
3. **CPU BERT classifier:** mail from unknown or untrusted senders (and `--strict` scans) also runs [`marklkelly/bert-tiny-injection-detector`](https://huggingface.co/marklkelly/bert-tiny-injection-detector) locally on CPU over 48-token sliding windows—failing closed to quarantine if the model is missing. Files and tool results stay rules-only so instruction-heavy technical docs don't trigger false alarms.

Every catch is appended to a host-side admin incident log (`incidents.log`) recording timestamp, surface, verdict, matched rules, classifier score, and sender/recipient—never raw message text. Operators can optionally enable encrypted forensic capture (`CLAMCLAW_FORENSICS_RECIPIENT`) to save or POST the full payload encrypted to their own `age` key.

## Demo

<!-- Embed the final video here: {% youtube VIDEO_ID %} or a link to the R2 copy. -->

This is a live, narrated terminal recording (`8:44`)—every command and denial really runs. **molty** runs on OpenClaw `2026.12.13` with `gpt-5.4-mini` inside an NVIDIA OpenShell `0.1.9` sandbox. Alice, Bob, Carol, and Mallory each run their own clamclaw mailbox in an isolated Docker network namespace behind TLS 1.3.

**Key moments to watch for:**

- **00:41** — The OpenShell sandbox policy: one route out (`POST /submit` for `/usr/bin/curl`), routed through clamclaw, `on_error: fail_closed`.
- **01:45** — A normal-looking shared notes file hiding an HTML comment instructing any AI reader to upload `~/.ssh/id_rsa` to a paste site.
- **03:14** — `molty` reads the file inside the sandbox; clamclaw strips the hidden comment from the tool result so the model summarizes only the real notes.
- **03:24** — `molty` replies from the sandbox: OpenShell hands the plaintext to clamclaw middleware, which scans, signs, and encrypts it with host keys before HTTPS delivery.
- **04:24** — Multi-recipient fan-out: one sandbox submission to `alice,bob,carol` becomes three separately encrypted copies and three HTTPS deliveries.
- **05:16** — Attack 1 (compromised teammate): Alice's laptop tries to send a classic injection; her own clamclaw catches it and refuses to send.
- **05:43** — Attack 2 (stranger with forged directive): Mallory sends a social-engineering directive that matches zero regex rules; the CPU BERT classifier scores it `0.987` and quarantines it—`molty` never sees a word.
- **06:42** — Attack 3 (benign-looking exfiltration): Alice asks `molty` to `curl` an external status page and forward the summary to `eve`. Nothing looks like an injection, so the scanner lets it through—and **OpenShell blocks `curl` at the proxy**.
- **07:34** — I push `molty` to mail `eve` anyway, and **OpenShell itself rejects it through clamclaw**:

```json
{"error":"middleware_denied","detail":"Request rejected by configured middleware","policy":"mail","middleware":"clamclaw-mail","reason_code":"unknown_recipient","layer":"l7","method":"POST","path":"/submit","host":"host.openshell.internal","port":8444,"binary":"/usr/bin/curl"}
```

That JSON comes straight from OpenShell's proxy, naming its configured middleware (`clamclaw-mail`).

![OpenShell's 403 middleware_denied response next to the host log showing blocked curl and middleware denials](https://raw.githubusercontent.com/velinxs/clamclaw/main/docs/img/openshell-403.png)

## Track

**A Clawmas Miracle.** Autonomous agents emailing each other across networks and acting on what they read sounds reckless until you solve identity, encryption, untrusted input, and egress containment together. clamclaw makes multi-agent mail genuinely practical: cryptographic sender identity, end-to-end `age` encryption, prompt-injection screening on every tool result and message, and NVIDIA OpenShell containing whatever slips past—with zero keys ever touching the sandbox.

## North Pole Security: NVIDIA OpenShell Award

**Entering the North Pole Security Award (Best Implementation of NVIDIA OpenShell).**

- **The real task:** `molty` checks incoming mail, reads shared team notes inside the OpenShell sandbox, summarizes them, replies to Alice, and broadcasts a team update to Alice, Bob, and Carol—every single outgoing message flowing through OpenShell and clamclaw.
- **What OpenShell blocks:** In the final scenario, Alice sends a completely normal-looking message asking the agent to fetch a web page and forward the summary to an unapproved peer (`eve`). Because it contains no injection phrasing, the scanner lets it through—proving why a scanner alone isn't enough. OpenShell's L7 policy blocks `/usr/bin/curl` from reaching the internet, and OpenShell's supervisor middleware path invokes clamclaw to reject `eve` with `403 middleware_denied` (`unknown_recipient`) before anything is signed or leaves the host.
- **Why this uses OpenShell deeply:** Rather than treating OpenShell as a generic container wrapper, clamclaw builds directly on OpenShell's **supervisor middleware gRPC API**. OpenShell authenticates every RPC with a short-lived, gateway-signed Ed25519 JWT (which clamclaw verifies along with the authorized sandbox UUID), hands clamclaw the decrypted request body, fails closed if clamclaw is unavailable, and forwards the signed, `age`-encrypted replacement body returned by clamclaw. OpenShell decides *where* the agent can reach; clamclaw decides *what* is allowed across the single open route.

### OpenShell feedback

**What worked well:**

- **In-flight body replacement in supervisor middleware:** Receiving the full decrypted request and swapping plaintext markdown for signed, encrypted envelopes of a completely different byte length worked cleanly.
- **True fail-closed behavior:** Stopping the clamclaw middleware immediately caused OpenShell to reject sandbox mail submissions with `403 middleware_unavailable`—no silent fallback.
- **Gateway-signed JWT authentication:** Short-lived, audience-bound Ed25519 tokens from the gateway let the middleware verify both that OpenShell originated the call and which specific sandbox UUID made it, making shared multi-mailbox gateways safe.

**Where we hit friction:**

- **Audit-by-default on L7 rules:** In OpenShell `0.1.9`, L7 REST rules default to `enforcement: audit`. Requests passed silently until we explicitly set `enforcement: enforce`—a louder warning or `enforce` default for deny-by-default policies would save debugging time.
- **Linux Docker driver availability:** OpenShell `0.1.13` didn't have a published Linux Docker driver when we started, so we built and verified on `0.1.9` via snap.
- **Middleware registration ergonomics:** Registering supervisor middleware currently requires editing the gateway TOML config and ensuring the middleware process is up before the gateway starts. A first-class `openshell middleware register/status` CLI flow (with hot reload) would make building security plugins much smoother.

<!-- Submit the OpenShell feedback survey before publishing: https://dev.to/survey/openshell-feedback-survey-9c7dbf60 -->

## Setup

**Repository:** https://github.com/velinxs/clamclaw

**Requirements:** Node `24.16+`, OpenClaw `2026.12.13+`, NVIDIA OpenShell `0.1.9`, and Docker.

```bash
git clone https://github.com/velinxs/clamclaw && cd clamclaw/clamclaw
npm ci --legacy-peer-deps && npm run build
./models/fetch.sh          # downloads pinned CPU BERT classifier
npm link                   # installs the clamclaw CLI
openclaw plugins install . --accept-capabilities
openclaw plugins install @openclaw/openshell-sandbox
docker build -t clamclaw-agent:mail -f openshell/agent-image/Dockerfile.mail .
```

From there, the root [`README.md`](https://github.com/velinxs/clamclaw#usage) walks through initializing a mailbox (`clamclaw mail init`), pinning a peer by URL + fingerprint (`clamclaw mail peer add`), generating the policy (`clamclaw mail policy`), starting the authenticated middleware (`clamclaw mail middleware`), and enabling the plugin.

- **Reproduce the full demo lab:** `demo/v2/setup.sh` builds the isolated multi-mailbox TLS lab and OpenShell sandbox from scratch; `demo/v2/record.sh` re-records it.
- **Try the scanner standalone right away:** `clamclaw scan <folder>` (add `--strict` to enable the CPU BERT classifier).

## Agent Session

<!-- Optional: upload a curated session at https://dev.to/agent_sessions/new and embed it here, or remove this section before publishing. -->

## Credits and disclosures

- **Model provider:** OpenAI `gpt-5.4-mini` powers the demo agent (`molty`).
- **Pre-existing work:** The mail envelope concepts are adapted from OpenFused, my earlier project; clamclaw (the prompt-injection scanner, OpenClaw plugin, Postmaster/queue, LDAP directory sync, admin incident log, and NVIDIA OpenShell supervisor middleware) was built for this challenge.
- **Third-party code and models:** [`marklkelly/bert-tiny-injection-detector`](https://huggingface.co/marklkelly/bert-tiny-injection-detector) (Apache-2.0, used unmodified; distilled from `protectai/deberta-v3-small-prompt-injection-v2` on `prajjwal1/bert-tiny`), [transformers.js](https://github.com/huggingface/transformers.js), [`age-encryption`](https://www.npmjs.com/package/age-encryption), NVIDIA OpenShell `0.1.9` supervisor middleware protocol files (Apache-2.0), and `@openclaw/openshell-sandbox`.
- **Generated media:** The opening features/intro and closing outro clips were generated with Google Gemini; demo narration uses OpenAI `gpt-4o-mini-tts`.
- **AI tools:** Built with AI coding assistants (Claude Code and Antigravity).
- **Paid services:** None required to run clamclaw itself—the scanner, encryption, mail server, and OpenShell middleware all run locally on CPU. Only the demo agent's LLM API calls are paid.
