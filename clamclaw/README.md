# clamclaw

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
clamclaw scan notes.md docs/            # files and directories (symlinks not followed)
cat message.txt | clamclaw scan - --strict
clamclaw scan inbox/ --json             # one JSON object per input
clamclaw scan shared/ --quarantine q/   # move flagged files, JSON report next to each
```

Exit codes: `0` nothing found, `1` suspicious or malicious found, `2` error. Binary files are skipped and reported. Files are read up to `--max-bytes` (4 MiB default); larger files report `truncated: true`.

## Benchmark: scanning this repo's saved docs

`clamclaw scan reference/` on 176 real OpenClaw, OpenShell, NemoClaw and DEV pages: 0.62 s, 5 flagged. Four are install pages with `curl ... | sh` one-liners (an agent told to run those would execute a remote script). The fifth is OpenClaw's own prompt-injection guide, which quotes real injection examples.

## Credits

- Classifier: [`marklkelly/bert-tiny-injection-detector`](https://huggingface.co/marklkelly/bert-tiny-injection-detector) (Apache-2.0), distilled from `protectai/deberta-v3-small-prompt-injection-v2`. Thresholds from its model card.
- Inference and tokenization: [transformers.js](https://github.com/huggingface/transformers.js).
- An earlier Rust version of the engine (same rules and tests) is in git history under `scanner/`.

## Local scan service

```bash
clamclaw serve --port 18799        # POST /scan {"text": "...", "strict": true}  ->  report JSON
```

Binds 127.0.0.1 only. Used by the OpenShell middleware adapter and the OpenClaw plugin.
