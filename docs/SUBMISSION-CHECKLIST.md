# Submission checklist (deadline: Dec 23, 2026, 11:59 PM PT)

## Ready

- Plugin: `clamclaw/`, OpenClaw plugin and standalone Clamclaw mail CLI. Authenticated OpenShell 0.1.9 smoke test verified queued encrypted fan-out, prompt-injection and unknown-recipient denials, and policy denial of an unauthorized route. See `docs/MAIL-AUDIT.md`. [Narrated v2 replay](../demo/clamclaw-v2.mp4) uses a real OpenClaw gateway, an OpenShell sandbox and two isolated Docker peers. See the [transcript](../demo/clamclaw-v2.md).
- Historical v1 demo video: `demo/clamclaw-demo-narrated.mp4` (6:22, TTS narration, pauses on key frames) built from the raw live recording `demo/clamclaw-demo.mp4` (4:00, no audio). Reproduce with `demo/setup.sh`, `demo/record.sh`, then `demo/narrate.py`.
- Updated DEV post draft: `docs/devto-post.md` (template sections filled, `published: false`).

## Needs you (nothing below has been done)

1. **Public repo.** `velinxs/openclaw-devto` is private, and it holds copies of third-party docs under `reference/`, spike scripts and planning notes. Suggest a new public repo with only `clamclaw/`, `demo/` and `docs/spike/FINDINGS.md`, or make this one public after removing `reference/`. Put the URL in the post's Setup section.
2. **Video.** Upload the v2 replay and captions, then embed it in the post.
3. **OpenShell feedback survey** (required for North Pole Security): https://dev.to/survey/openshell-feedback-survey-9c7dbf60 . The post's "OpenShell feedback" section has the points to reuse.
4. **Post.** Add the completed v2 video and final verified setup details.
5. **Read the post** and change anything that does not sound like you. Disclosures list OpenAI as the model provider, OpenFused as your earlier project, and Claude Code as a build tool; edit as you see fit.
6. **Publish** on DEV with `#openclawchallenge`. Track: A Clawmas Miracle, opted into North Pole Security.
7. Optional: npm publish of `clamclaw` (the post does not depend on it; install from the repo path works).
8. Eligibility for the DGX Spark: legal resident of a listed country (see the FAQ).

## Housekeeping

- The OpenAI key saved by mistake under `openrouter.ai` in this environment's network secrets: delete that entry, and rotate the key if you have not (one request went to openrouter.ai with it).
- The demo was recorded in the cloud session's own virtual screen (Xvfb + xterm + ffmpeg), not on the VPS: the verified stack (Docker, OpenShell 0.1.9, OpenClaw 2026.12.13, the OpenAI network secret) lives here, and installing it on the VPS would have meant touching its Docker and its existing OpenClaw.
