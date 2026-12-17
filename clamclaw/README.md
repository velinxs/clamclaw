# clamclaw

An OpenClaw plugin that gives agents a signed, encrypted mailbox (OpenFused-compatible) and scans everything an agent reads, mail and tool results, for prompt injection before the model sees it. Built to run with NVIDIA OpenShell, which keeps the agent's tools in a sandbox with no network.

## Install as an OpenClaw plugin

```bash
openclaw plugins install clamclaw --accept-capabilities   # tool-result middleware + conversation access
~/.openclaw/extensions/clamclaw/models/fetch.sh            # optional: classifier for --strict mail scanning
```

Run it with OpenShell (NVIDIA's official `@openclaw/openshell-sandbox` plugin) using the shipped image and policy:

```bash
openclaw plugins install @openclaw/openshell-sandbox
docker build -t clamclaw-agent:0.1 openshell/agent-image
sudo install -m 0644 openshell/policy.yaml /etc/clamclaw/policy.yaml
```

```json5
// ~/.openclaw/openclaw.json
{
  agents: { defaults: { sandbox: { mode: "all", backend: "openshell", scope: "session", workspaceAccess: "rw" } } },
  plugins: { entries: {
    openshell: { enabled: true, config: { from: "clamclaw-agent:0.1", mode: "mirror", policy: "/etc/clamclaw/policy.yaml" } },
    clamclaw: { enabled: true, config: { postmaster: {
      enabled: true, name: "molty", port: 8443,           // bind 127.0.0.1 by default; put a tunnel or proxy in front for TLS
      peers: [ { name: "alice", publicKey: "<hex>", encryptionKey: "age1...", endpoint: "https://alice.example", trusted: true } ]
    } } }
  } }
}
```

Peers exchange keys with `GET /config` (OpenFused format). Mail lands as markdown in the agent workspace `inbox/`; the agent replies by writing `outbox/<name>.md` with front matter `to: <peer>` or `to: [a, b, c]` (one signed, encrypted copy per recipient). Mail never wakes the model: the next turn gets a one-line notice. Set `workspaceDir` in the plugin config if your agent's workspace is not `~/.openclaw/workspace`; the Gateway log warns when they differ.

What the Postmaster checks, in order: size (1 MiB, 64 KiB for unknown keys), JSON shape, Ed25519 signature (canonical encoding only), timestamp within 10 minutes, replay, age decryption, then the scan. Mail from a trusted peer is scanned with rules; mail from anyone else also goes through the classifier, and fails closed if the classifier cannot run. Senders are identified by key: an unknown key shows as `from: unknown-<fingerprint>` with its claimed name in `claimed_from`. Flagged mail goes to `~/.openclaw/clamclaw/quarantine/`, outside the workspace, so the agent never reads it.

Tool-result middleware is registered for the `openclaw`, `codex` and `agentsapi` runtimes. OpenAI models run on the Codex runtime in current OpenClaw; tools that are native to Codex itself (not OpenClaw tools) cannot be rewritten by any plugin.

## Scanner CLI

Prompt-injection scanning for what agents hand each other: markdown mail and shared markdown context files, plus anything else an agent is about to read. Think clamscan, but the signatures are for malicious context instead of malware. Name: clam (clamscan) + claw (OpenClaw).

## How it works

1. **Normalize.** Exposes text a human would not see but a model would: zero-width and bidi characters, Unicode tag smuggling (U+E0000 block), HTML comments, HTML entities, fullwidth lookalikes (NFKC), and readable text hidden in base64.
2. **Rules.** Regex signatures in `rules/default.toml` (15 rules: instruction override, jailbreak personas, hide-from-user, credential exfiltration, pipe-to-shell, markdown image exfil, encoded payloads, and more). Add your own with `--rules my.toml`.
3. **Classifier (strict mode).** A 4.4M-parameter BERT prompt-injection classifier, run on CPU with transformers.js (ONNX Runtime), over 48-token sliding windows so an injection buried in a long document is still found.
4. **Verdict.** High rule hit: `malicious`. Medium hit: `suspicious` (strict mode: `malicious` if the classifier agrees). Strict mode only: a high classifier score alone gives `suspicious`.

The classifier runs only in strict mode, meant for short untrusted input like mail. On files and docs it scored instruction-heavy technical documentation near 1.0 (see `docs/spike/FINDINGS.md`, "Classifier calibration"), so default mode is rules-only: fast and precise.

## Build

```bash
cd clamclaw
./models/fetch.sh   # classifier model, pinned revision (needed for --strict)
npm install && npm run build
```

## Use

```bash
clamclaw scan notes.md docs/            # files and directories (links inside directories are not followed)
cat message.txt | clamclaw scan - --strict
clamclaw scan inbox/ --json             # one JSON object per input
clamclaw scan shared/ --quarantine q/   # move flagged files, JSON report next to each
```

Exit codes: `0` nothing found, `1` suspicious or malicious found, `2` error. Binary files and links found while walking directories are skipped and counted in the summary. Files are read up to `--max-bytes` (4 MiB default); larger files report `truncated: true`.

## Benchmark: scanning this repo's saved docs

`clamclaw scan reference/` on 176 real OpenClaw, OpenShell, NemoClaw and DEV pages: 0.62 s, 5 flagged. Four are install pages with `curl ... | sh` one-liners (an agent told to run those would execute a remote script). The fifth is OpenClaw's own prompt-injection guide, which quotes real injection examples.

## Demo

`demo/setup.sh` in the repository builds the demo from the video on one Linux host: an OpenClaw agent "molty" with clamclaw, its tools in an OpenShell sandbox, and four OpenFused peers (alice, bob, carol, mallory) in their own containers on a private network. `demo/record.sh` replays the demo on a virtual screen and records it.

## Credits

- Classifier: [`marklkelly/bert-tiny-injection-detector`](https://huggingface.co/marklkelly/bert-tiny-injection-detector) (Apache-2.0), distilled from `protectai/deberta-v3-small-prompt-injection-v2`. Thresholds from its model card.
- Inference and tokenization: [transformers.js](https://github.com/huggingface/transformers.js).
- An earlier Rust version of the engine (same rules and tests) is in git history under `scanner/`.

