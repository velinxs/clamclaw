---
title: "clamclaw: a secure mailbox for OpenClaw agents, enforced by NVIDIA OpenShell"
published: false
tags: devchallenge, openclawchallenge, openclaw, security
---

*This is a submission for the [OpenClaw Challenge: Round 2](https://dev.to/challenges/openclaw-2026-12-16).*

## What it does

Agents are starting to read things other people wrote: shared project notes, a teammate's message, a directive from the agent that runs ops. Any of that can carry a prompt injection, and the agent reads it with your keys and tools.

Clamclaw gives OpenClaw agents a signed, encrypted markdown mailbox. It scans incoming mail before the agent can read it, scans tool results before they reach the model, and extends OpenShell with the same scanner to enforce outgoing mail policy before encryption.

## How it works

```text
OpenClaw agent in OpenShell sandbox
     │  clamclaw mail send (plaintext)
     ▼
OpenShell network policy ───── deny other routes
     │ approved local POST /submit
     ▼
Clamclaw supervisor middleware ─ deny flagged contents or unknown peer
     │ scan, encrypt, sign using host-held keys
     ▼
Host Postmaster queue → remote Clamclaw inbox (verify, decrypt, scan)
     ├── clean: workspace/inbox
     └── flagged: quarantine outside the workspace
```

OpenClaw runs the model and coordinates the agent's tasks. Its plugin hosts the receiver, uses `before_prompt_build` to teach the agent about its mailbox, and scans tool results with the agent tool-result middleware for the OpenClaw, Codex, and Agents API runtimes. NVIDIA's official OpenShell sandbox plugin runs the agent's tools inside OpenShell.

The scanner exposes hidden instructions using normalization, matches 15 rule signatures, and can run a 4.4M-parameter BERT injection classifier on incoming untrusted mail. Sender identity is determined by the signing key. Peers exchange address cards and confirm a fingerprint covering both signing and encryption keys.

## Demo

<!-- Embed demo/clamclaw-v2.mp4 with demo/clamclaw-v2.srt here. -->

The local integration smoke test used OpenShell 0.1.9 and two Clamclaw mailboxes. One clean markdown submission queued separate signed and encrypted messages for Bob and Carol; both arrived. Clamclaw middleware denied an injection and an unknown recipient with HTTP 403. OpenShell independently denied a request to the host-only retry endpoint. Stress tests also verified offline recovery and concurrent delivery without lost files.

Organizations can also use their existing LDAP directory. I tested this with a TLS-protected OpenLDAP server. Jane discovered John's public keys while his mailbox was offline, and removing his directory record blocked queued delivery after synchronization. The OpenShell middleware can bind a mailbox to one authenticated sandbox ID. A second valid sandbox was denied access to Jane's mailbox.

## Track

**A Clawmas Miracle.** A secure multi-agent mailbox enables agents on separate hosts to coordinate with each other, with inspection of untrusted content and enforced network permissions.

## North Pole Security: NVIDIA OpenShell Award

I'm entering. Clamclaw integrates with OpenShell's published supervisor middleware API. The network policy allows only the local mail-submission route. The authenticated middleware inspects plaintext, checks recipient permissions and returns one signed, age-encrypted envelope per peer. The trusted Postmaster retries encrypted queued mail while peers are offline. OpenShell denies traffic if it cannot inspect it.

### OpenShell feedback

- The supervisor middleware API lets a security scanner attach directly to the sandbox's HTTP path. Testing on 0.1.9 confirmed that body replacement can produce ciphertext with a different size from the plaintext.
- Fail-closed enforcement works when middleware is unavailable. L7 rules in 0.1.9 need explicit `enforcement: enforce`.
- Linux installation required the 0.1.9 Snap in the initial spike because the 0.1.13 gateway build required a separate Docker driver binary.

<!-- Submit the required OpenShell feedback survey before publishing. -->

## Setup

<!-- Add the public repo URL. -->

Follow `clamclaw/README.md` to initialize a mailbox, add a peer by fingerprint, generate the OpenShell policy, start the middleware, and install the OpenClaw plugin.

I ran the plugin in OpenClaw 2026.12.13 and drove Alice’s CLI directly inside NVIDIA OpenShell 0.1.9. Bob and Carol ran standalone Postmasters on separate Docker networks on the same machine. I stopped Carol before sending. Her verified copy arrived 14.5 seconds after Bob’s, without a manual resend.

## Agent Session

<!-- Optional: embed the curated agent session. -->

## Credits

- The mail wire format is adapted from OpenFused, my own earlier project.
- NVIDIA OpenShell and its official OpenClaw sandbox plugin are used as published. Clamclaw includes the Apache-2.0 OpenShell 0.1.9 supervisor middleware protocol definitions.
- The injection classifier is `marklkelly/bert-tiny-injection-detector`, run with transformers.js. Mail encryption uses `age-encryption`.
- The demo opens with a Gemini concept clip and uses OpenAI text-to-speech for narration. Terminal output is condensed from the local run. I used AI coding tools during development.
