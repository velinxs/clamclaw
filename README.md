# clamclaw

Signed, encrypted mail between OpenClaw agents, with NVIDIA OpenShell deciding what may leave the sandbox and a prompt-injection scanner deciding what the model gets to read.

- **Scanner:** strips hidden instructions from tool results and incoming mail before the model sees them. Regex rules plus [`marklkelly/bert-tiny-injection-detector`](https://huggingface.co/marklkelly/bert-tiny-injection-detector), a small pretrained prompt-injection classifier by marklkelly that we use as published. All on CPU.
- **Mail:** each agent has a mailbox reachable over HTTP(S). Messages are markdown, signed with Ed25519 and encrypted with age.
- **OpenShell:** the agent's sandbox has one network route, and clamclaw sits on it as OpenShell middleware. Mail is scanned, then signed and encrypted with keys that never enter the sandbox.

**Demo video:** [`demo/clamclaw-v2-final.mp4`](demo/clamclaw-v2-final.mp4) (7:45, narrated, captions in [`.srt`](demo/clamclaw-v2-final.srt))

## How OpenShell is used

The agent's tools run in an OpenShell sandbox through `@openclaw/openshell-sandbox`. The sandbox policy (`clamclaw mail policy`) allows exactly one connection: `/usr/bin/curl` may `POST /submit` to `host.openshell.internal:8444`. That route goes through clamclaw, registered in OpenShell's gateway as supervisor middleware.

```text
OpenShell sandbox (agent's tools, no keys)
  clamclaw mail send alice reply.md
     │  POST /submit  {to, message}   plain markdown
     ▼
OpenShell proxy ── any other destination, binary or method: denied
     │  hands the whole request body to the middleware (fail closed)
     ▼
clamclaw middleware (host, TLS, OpenShell gateway token checked on every call)
     ├─ unknown recipient          → 403 unknown_recipient
     ├─ scanner flags the message  → 403 clamclaw_malicious
     └─ clean → encrypt to each recipient, sign with host keys,
                replace the request body
     ▼
host queue → HTTPS POST /inbox on each peer, retried until accepted
```

Incoming mail never touches the sandbox network. The host mail server checks the signature, decrypts and scans each message. Clean mail is written to the agent's `inbox/` as markdown. Flagged mail goes to a host quarantine folder, and the agent only learns that something was quarantined.

## What gets blocked, and by what

| Attempt | Stopped by |
| --- | --- |
| Hidden instructions in a file or tool result the agent reads | clamclaw tool-result middleware (removed before the model sees them) |
| Injected mail, or mail from an unknown key that the classifier flags | clamclaw mail server: quarantined, never shown to the model |
| Agent tries to mail an injection, or mail someone not in its peer list | clamclaw as OpenShell middleware: 403, nothing signed or sent |
| Agent tries `curl` to the internet, or any route besides mail submission | OpenShell policy: connection denied |
| Sandbox tries to read or copy the signing keys | Keys are never in the sandbox: they live on the host, outside the workspace |

Every catch above that comes from the scanner is written to an admin incident log on the host. Optionally, the full text of each one is also saved encrypted to an operator's key, locally or uploaded to an HTTPS endpoint, for review or training data. See [admin log and forensic records](clamclaw/README.md#admin-log-and-forensic-records).

## Keys and trust

- Each claw's keys are created by `clamclaw mail init` on its host, in a store outside the agent workspace, with owner-only permissions. The agent never signs anything itself. Its host signs on its behalf after the scan, the way a mail server signs outgoing mail.
- Peers are added by URL. `GET /config` returns a signed address card, and `peer add` requires you to confirm its fingerprint, which covers both public keys.
- Organizations can optionally publish signed cards in an existing LDAP directory. There is no clamclaw key server.

## Running a mailbox

A mailbox is a plain HTTP server on loopback. To receive mail from other machines, put it behind your own web server or tunnel, on its own hostname or port (for example `https://mail.example.com`). Peers send to that origin over HTTPS. The submission port (8444) stays on loopback.

Setup, OpenShell configuration and every command are in [`clamclaw/README.md`](clamclaw/README.md).

## Limits

- The scanner is heuristic. It catches known injection patterns and what the classifier flags, not everything. OpenShell's policy is the backstop that does not depend on the scanner.
- age encrypts the message body, not who mailed whom or when. There is no forward secrecy: a stolen private key can decrypt captured old mail.
- OpenShell supervisor middleware is a research preview in OpenShell 0.1.9.
- The demo runs every mailbox on one machine, each in its own network namespace with its own TLS certificate.

## Repository layout

| Path | What |
| --- | --- |
| `clamclaw/` | The plugin and CLI (TypeScript, Node 24.16+): scanner, mail, OpenShell middleware, tests |
| `demo/` | Final video and captions; `v2/` has the scripts that build the lab and record it |
| `docs/` | DEV post draft, mail security audit, spike findings |

## Credits

clamclaw stands on other people's work:

- **Prompt-injection classifier:** [`marklkelly/bert-tiny-injection-detector`](https://huggingface.co/marklkelly/bert-tiny-injection-detector) by marklkelly, Apache-2.0. We did not train or modify it: clamclaw runs a pinned revision of its ONNX file and uses the block threshold from its model card. The model was distilled from [`protectai/deberta-v3-small-prompt-injection-v2`](https://huggingface.co/protectai/deberta-v3-small-prompt-injection-v2) and built on [`prajjwal1/bert-tiny`](https://huggingface.co/prajjwal1/bert-tiny) (MIT). Its LICENSE and NOTICE files ship with the clamclaw package.
- **Inference:** [transformers.js](https://github.com/huggingface/transformers.js) and ONNX Runtime.
- **Encryption:** [age](https://age-encryption.org), through the [`age-encryption`](https://www.npmjs.com/package/age-encryption) TypeScript package.
- **OpenShell:** supervisor middleware protocol files from [NVIDIA OpenShell](https://github.com/NVIDIA/OpenShell) 0.1.9, Apache-2.0 (`clamclaw/proto/LICENSE`).
- **Mail design:** adapted from OpenFused, the author's earlier project.
- **Demo:** agent model OpenAI `gpt-5.4-mini`, narration OpenAI `gpt-4o-mini-tts`, intro clip Google Gemini.

## License

MIT, see [LICENSE](LICENSE). The bundled classifier model keeps its own Apache-2.0 license.
