# Handoff: cloud session to local workstation (2026-12-18)

The cloud session stopped here so the next round of work can run on your workstation.
Branch: `claude/exciting-allen-ux28cp`. Working tree was clean at commit 71e1642 before this file.

## Where things stand

Done and pushed:
- clamclaw plugin: scanner (normalize, 15 rules, bert-tiny classifier), tool-result middleware for all three runtimes (openclaw, codex, agentsapi), receive server ("Postmaster"), outbox sender, CLI `scan`. 68 tests pass.
- Demo v1: `demo/clamclaw-demo.mp4` (raw take 6) and `demo/clamclaw-demo-narrated.mp4` (TTS, freeze-frame holds).
- Drafts: `docs/devto-post.md`, `docs/SUBMISSION-CHECKLIST.md`. Spike notes: `docs/spike/FINDINGS.md`.

Problems you raised with v1 (still open):
1. Viewers see "OpenFused" and don't know what it is. The peers in the video run the OpenFused CLI, and the narration names it.
2. clamclaw doesn't really integrate with OpenShell. It ships a policy and image, OpenShell does its normal job, and mail is sent and received on the host, around OpenShell.
3. `clamclaw` CLI cannot send mail. It only has `scan`.
4. All "claws" run on one box, and only molty is a real claw. A demo over a network between separate claws is stronger.

## Decisions made

- Rewrite the useful parts of OpenFused inside clamclaw (TypeScript, same package). No separate OpenFused dependency, no OpenFused name in the demo.
- Transport is plain HTTP(S) push only. No pull mode, no NAT handling. Anyone who wants their inbox reachable puts it behind their own web server or tunnel.
- Keys stay on each claw's host, outside the sandbox. The agent never signs. Its clamclaw signs and encrypts on its behalf, after the scan (same idea as DKIM on an outgoing mail server).
- Encryption happens last. OpenShell can read the agent's outgoing mail because it terminates the sandbox's TLS; it cannot read age ciphertext, so scanning and policy happen before encryption.
- The next experiment and the video happen on your workstation, with the demo's remote terminal shown on a virtual screen.

## Plan (agreed in outline, not started)

`clamclaw mail` CLI and server, stripped from OpenFused:
- Keep: key generation, address card (`GET /config`: name, keys, fingerprint), add peer by URL plus a one-time fingerprint check, push delivery (`POST /inbox`), commands `init`, `peer add`, `send`, `inbox`, `serve`.
- Drop: SSH and rsync, context store, shares, watch, compact, validate, A2A task routes, `/ls` and `/read`, pull delivery (`GET /outbox/{name}`).
- Already exists to build on: `clamclaw/src/mail/wire.ts`, `postmaster.ts`, `outbox.ts`.
- Wire format stays the same as now (signed `from\ntimestamp\nmessage`, Ed25519, age).

OpenShell integration (outgoing path):
- The agent in the sandbox sends plain markdown mail with `clamclaw mail send` (no keys in the sandbox).
- OpenShell policy, generated from the peer list, allows only `POST /inbox` to known peers.
- clamclaw runs as OpenShell supervisor middleware: scans the body, then signs and encrypts it with the host-held keys before it leaves.
- Incoming path stays on the host: verify, decrypt, scan, then write into the workspace.
- First check before building: can 0.1.9 middleware replace a request body with one of a different size? Middleware is a research preview.

Demo v2:
- Two or more real claws on separate machines or VMs talking over a network.
- Show: OpenShell allowing mail to a known peer, blocking mail or exfiltration to anything else, clamclaw quarantining an injected message.
- Re-record and re-narrate. Then update README, post, narration and checklist to drop OpenFused.

## Open questions

- Registry: skip it for the challenge and use add-by-URL plus fingerprint? (Recommended: skip.)
- Which machines or VMs host the claws on your workstation, and which model key each one uses.

## Environment notes for rebuilding locally

- Node 24.16 or newer. OpenClaw 2026.12.13. OpenShell 0.1.9 (snap stable; 0.1.13 had no Linux Docker driver when tested). Docker.
- With an OpenAI default model, OpenClaw runs turns on the Codex runtime. The tool-result middleware must list `["openclaw","codex","agentsapi"]` or poisoned tool results reach the model unfiltered.
- `openclaw config set/patch` goes through a running Gateway: stop the Gateway first.
- The TUI needs `gateway.auth.mode token` and a token. The cloud demo kept it in `/root/clamclaw-demo/.gateway-token` (never committed).
- Remove `BOOTSTRAP.md` and set an identity, or the agent opens by asking for a name.
- OpenShell 0.1.9 L7 rules default to `enforcement: audit`; set `enforce`.
- Middleware is registered in the gateway config TOML and must be running before the gateway and sandboxes start. It fails closed (403 `middleware_unavailable`).
- `demo/setup.sh`, `demo/record.sh`, `demo/logs.py`, `demo/narrate.py` are the v1 scripts. They assume `/root/clamclaw-demo` and the OpenFused CLI for peers; both change in v2.
- Narration TTS used OpenAI `gpt-4o-mini-tts`, voice `marin` (model shuts down Jan 6, 2027).

## Housekeeping still on you

- Delete the OpenAI key that was saved under the openrouter.ai network secret in the cloud environment, and rotate it.
- Nothing has been published: repo is private, no npm or ClawHub publish, no DEV post, no survey.

## Local implementation update (2026-12-18)

- `clamclaw mail init`, `peer add`, `send`, `inbox`, `serve`, `middleware`, and `policy` are implemented. Peer fingerprints bind both public keys.
- Native OpenShell HTTP hooks v2 middleware scans plaintext markdown then age-encrypts and signs it with the host keys. `transport: openshell` configures the existing OpenClaw plugin to use that path.
- A real 0.1.9 Docker sandbox verified clean mail delivery (receiver verified and decrypted it), malicious mail denied by middleware (403 `clamclaw_malicious`), and GET `/config` denied by OpenShell policy (403). This validates the variable-length body replacement.
- Setup is in `clamclaw/README.md`. The old recorded video and scripts are historical; the next step is a real two-machine OpenClaw demo using only Clamclaw.

## Mail security and usability audit

The queue-based transport described in `docs/MAIL-AUDIT.md` supersedes the direct-to-peer sandbox route above. The current plugin and CLI use signed public cards, an authenticated OpenShell submission hook, host-only encrypted pending envelopes, durable replay receipts and independent push retries. Live OpenShell 0.1.9 authenticated fan-out and policy denials passed. See the audit for stress results, archive behavior and remaining demo work.

## LDAP discovery and authenticated mailbox binding

Use existing authenticated LDAP (OpenLDAP, AD or Samba), with public signed cards in `labeledURI`. See the README organization directory section. `mail card --ldap` outputs the LDIF attribute, and `mail directory sync` reads and verifies the directory. No custom server. Directory contacts stay untrusted for scanning. Native mail services reload peers per request. The optional `mail middleware --sandbox-id <uuid>` binds mail submission authority to a verified OpenShell supervisor identity. The live OpenLDAP and OpenShell lab passed offline discovery, revocation, TLS and signature rejection, authorized send and cross-sandbox denial. A2A remains outside scope.
