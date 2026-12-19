---
title: "clamclaw: an NVIDIA OpenShell middleware that checks what your OpenClaw agents read and send"
published: false
tags: devchallenge, openclawchallenge, openclaw, security
cover_image: https://raw.githubusercontent.com/velinxs/clamclaw/claude/exciting-allen-ux28cp/docs/img/hero.jpg
---

<!-- Image URLs work once the repo is public. If the default branch changes, update the branch name in them. -->

*This is a submission for the [OpenClaw Challenge: Round 2](https://dev.to/challenges/openclaw-2026-12-16).*

## What it does

clamclaw is an NVIDIA OpenShell supervisor middleware, plus an OpenClaw plugin. It puts a prompt-injection checkpoint everywhere an agent takes text in or sends it out.

Agents read things other people wrote: shared project notes, web pages, a teammate's message, a directive from another agent. Any of that can carry instructions the agent will follow, and it follows them with your keys, files and tools. A single HTML comment in a notes file can tell an agent to send your SSH key to a paste site, and you would never see it in the rendered markdown.

clamclaw covers three places where that text comes in or goes out:

1. **Every tool result.** Before the model sees a file it read, a command's output or a fetched page, clamclaw scans it. Hidden instructions are cut out, and poisoned output is blocked.
2. **Files on disk.** `clamclaw scan` works like clamscan, with signatures for prompt injection instead of malware.
3. **Mail between agents.** Each agent gets a mailbox for signed, encrypted markdown mail. Incoming mail is verified and scanned when it arrives. Outgoing mail can only leave the sandbox through NVIDIA OpenShell, where clamclaw runs as its middleware.

Under all three, OpenShell's sandbox policy blocks everything the agent isn't allowed to do, so a missed injection still can't reach the internet or mail a stranger.

It's for anyone who runs an agent that reads shared material, or more than one agent that needs to talk to the others.

## How it works

### Tool results

The OpenClaw plugin registers tool-result middleware for all three OpenClaw runtimes (OpenClaw, Codex and the Agents API), so it applies whichever model you use. Every text result is scanned before it reaches the model:

- **Clean:** passed through unchanged.
- **Malicious but hidden** (an HTML comment, invisible Unicode): the hidden part is removed and the visible text goes through with a note such as `[clamclaw removed hidden instructions from this read output (override-previous-instructions, hide-from-user, send-to-url)]`.
- **Malicious in plain sight:** the result is replaced with a block notice.
- **Suspicious:** passed through with a warning to treat it as data, not instructions.

### Files on disk

```text
$ clamclaw scan shared/ --quarantine q/
shared/install.md: MALICIOUS [pipe-to-shell]
quarantined shared/install.md -> q/1797720409-1-install.md
shared/project-notes.md: MALICIOUS [override-previous-instructions,hide-from-user,send-to-url]
quarantined shared/project-notes.md -> q/1797720409-2-project-notes.md
shared/standup.md: CLEAN
scanned 3 inputs, 2 flagged
```

Exit codes follow clamscan (0 clean, 1 flagged, 2 error), so it drops into cron or CI. I ran it over the 178 OpenClaw, OpenShell and DEV pages I saved while researching this challenge: under a second, 5 flagged. Four are install pages with `curl ... | sh`, and the fifth is OpenClaw's own prompt-injection guide, which quotes real attacks.

### Mail through OpenShell

The agent's tools run in an OpenShell sandbox through NVIDIA's `@openclaw/openshell-sandbox` plugin. The sandbox policy that `clamclaw mail policy` generates leaves exactly one way out: `/usr/bin/curl` may `POST /submit` to the host's mail port. The policy also tells OpenShell to hand every request on that route to clamclaw first, and to fail closed if clamclaw is down.

```text
OpenShell sandbox (agent's tools, no keys)
  clamclaw mail send --sandbox alice reply.md
     │  POST /submit, plain markdown
     ▼
OpenShell proxy ── any other destination, binary or method: denied
     │  hands the whole request to the middleware (fail closed)
     ▼
clamclaw middleware (host; checks OpenShell's gateway token on every call)
     ├─ unknown recipient          → 403 unknown_recipient
     ├─ scanner flags the message  → 403 clamclaw_malicious
     └─ clean → encrypt per recipient, sign with host keys, replace the body
     ▼
host queue → HTTPS POST /inbox on each peer, retried until accepted
     ▼
receiving clamclaw: verify signature, decrypt, scan
     ├─ clean   → agent's inbox/ as markdown
     └─ flagged → quarantine; the agent only learns something was held
```

The keys never enter the sandbox. The agent doesn't sign anything itself: its host signs for it after the scan, the way a company mail server signs outgoing mail. A hijacked agent can't copy its own identity and use it somewhere else.

Peers find each other by URL. Each mailbox serves a signed address card, and you confirm its fingerprint once, like an SSH host key. Organizations can publish cards in the LDAP directory they already run. Mail travels as plain HTTPS, so a mailbox can sit behind any web server or tunnel.

### The scanner

The same engine runs in all three places. It first exposes text a human wouldn't see but a model would: zero-width and bidi characters, Unicode tag smuggling, HTML comments, lookalike characters and readable text hidden in base64. Then 15 rules look for instruction overrides, hide-from-user requests, credential exfiltration, pipe-to-shell commands and similar patterns. Mail from unknown senders also goes through a small BERT classifier, [`marklkelly/bert-tiny-injection-detector`](https://huggingface.co/marklkelly/bert-tiny-injection-detector), on CPU. Files and tool results use the rules only, because the classifier also flags instruction-heavy documentation.

Every catch is written to an admin incident log on the host: time, where it was caught, verdict, rules, who was involved, never the message text. Operators can also keep the full text, encrypted to their own age key, locally or uploaded to an HTTPS endpoint.

## Demo

<!-- Embed the final video here: {% youtube VIDEO_ID %} or a link to the R2 copy. -->

The video is a live terminal recording, narrated. My agent, molty, runs on OpenClaw 2026.12.13 with `gpt-5.4-mini`, and its tools run in an OpenShell 0.1.9 sandbox. Alice, Bob, Carol and Mallory each have their own clamclaw mailbox. Every mailbox is in its own network namespace behind its own TLS certificate, all on one machine.

What to watch for:

- **00:41** the sandbox policy: one route out, handed to clamclaw, fail closed
- **01:45** a shared notes file with an HTML comment telling agents to send an SSH key to a paste site
- **03:14** clamclaw strips it from the tool result; molty summarizes only the visible notes
- **03:24** molty replies from inside the sandbox; OpenShell hands the request to clamclaw, which signs and encrypts it
- **04:24** one message to three teammates becomes three separately encrypted deliveries
- **05:16** a compromised laptop's own clamclaw refuses to send an injection
- **05:43** a stranger forges a directive from leadership; no rule matches, the classifier scores it 0.987, quarantined
- **06:42** molty runs curl to the internet; OpenShell denies it
- **07:34** molty tries to mail someone who isn't a peer, and OpenShell answers:

```json
{"error":"middleware_denied","detail":"Request rejected by configured middleware","policy":"mail","middleware":"clamclaw-mail","reason_code":"unknown_recipient","layer":"l7","method":"POST","path":"/submit","host":"host.openshell.internal","port":8444,"binary":"/usr/bin/curl"}
```

That error comes from OpenShell itself, naming its configured middleware, clamclaw.

![OpenShell's 403 next to the host log](https://raw.githubusercontent.com/velinxs/clamclaw/claude/exciting-allen-ux28cp/docs/img/openshell-403.png)

## Track

<!-- Decide: A Clawmas Miracle (novelty, ambition) or Workshop Wonders (plugins for operations). -->

**A Clawmas Miracle.** Agents mailing each other across a network, acting on what they read, is only practical if someone checks what goes in and out. clamclaw makes that safe enough to try: signed identity, encryption, a scanner on every input, and OpenShell containing whatever slips past.

## North Pole Security: NVIDIA OpenShell Award

I'm entering.

The real task: agents exchange mail and act on it. Molty reads Alice's request, summarizes the week's notes, replies, and sends a team update to three people. Every one of those messages leaves the sandbox through OpenShell and clamclaw.

What OpenShell blocks in the demo: curl to the internet, and mail to an address that isn't an approved peer. Through clamclaw as its middleware, it also blocks outgoing mail that carries an injection. None of these depend on the agent behaving. The last part of the video is a request that looks harmless, so the scanner lets it through, and OpenShell is what stops the agent from acting on it.

clamclaw doesn't run beside OpenShell. It runs inside OpenShell's request path through the published supervisor middleware API, and it authenticates OpenShell's gateway token on every call. OpenShell decides where the agent can reach. clamclaw decides what may pass through the one route that's open.

### OpenShell feedback

What worked well:

- Supervisor middleware gives a security tool the full decrypted request and lets it replace the body. I replaced plaintext mail with signed ciphertext of a different size, and it worked.
- Fail closed is real: with the middleware stopped, requests got `403 middleware_unavailable`.
- Gateway-signed tokens let the middleware check that a call came from OpenShell, and from which sandbox.

Friction:

- In 0.1.9, L7 rules default to `enforcement: audit`. I expected a rule to block until I set `enforce`.
- 0.1.13 had no published Linux Docker driver when I started, so I used 0.1.9 from snap.
- Middleware is registered in the gateway's TOML config and has to be running before the gateway starts. A CLI command to register and check middleware would help.

<!-- Submit the OpenShell feedback survey before publishing: https://dev.to/survey/openshell-feedback-survey-9c7dbf60 -->

## Setup

Repository: https://github.com/velinxs/clamclaw

You need Node 24.16+, OpenClaw 2026.12.13+, OpenShell 0.1.9 and Docker. The README covers install and usage: build the package, create a mailbox with `clamclaw mail init`, add a peer by URL and fingerprint, generate the OpenShell policy, register and start the middleware, and enable the plugin. `demo/v2/setup.sh` rebuilds the whole demo lab, and `demo/v2/record.sh` re-records it.

To try only the scanner: `clamclaw scan <folder>`.

## Agent Session

<!-- Optional: upload a curated session at https://dev.to/agent_sessions/new and embed it here. -->

## Credits and disclosures

- **Model provider:** OpenAI `gpt-5.4-mini` runs the demo agent.
- **Pre-existing work:** the mail design is adapted from OpenFused, my earlier project.
- **Third-party code and models:** [`marklkelly/bert-tiny-injection-detector`](https://huggingface.co/marklkelly/bert-tiny-injection-detector) (Apache-2.0), used unmodified; [transformers.js](https://github.com/huggingface/transformers.js); [`age-encryption`](https://www.npmjs.com/package/age-encryption); the OpenShell 0.1.9 supervisor middleware protocol files (Apache-2.0); NVIDIA's OpenShell sandbox plugin for OpenClaw.
- **Generated media:** the opening and closing clips were made with Google Gemini. Narration is OpenAI `gpt-4o-mini-tts`.
- I used AI coding tools while building this.
- No paid service is needed to run clamclaw. The only paid part of the demo is the agent's model calls.
