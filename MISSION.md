# Mission

Win the **North Pole Security Award (Best Implementation of NVIDIA OpenShell)** in the DEV OpenClaw Challenge: Round 2. Prize: NVIDIA DGX Spark.

Deadline: **December 23, 2026, 11:59 PM PT.** Everything we read is saved under `reference/` (see `reference/README.md`). Binding rules: `reference/devto/openclaw-2026-12-16-contest-rules.md`.

## What the award asks for

An OpenClaw workflow that uses NVIDIA OpenShell to **complete a real task while blocking actions outside its approved permissions**.

Judged on:

1. Meaningful use of OpenShell
2. Creative security implementations
3. Practical usefulness

Plus the general criteria every entry gets: meaningful use of OpenClaw, practical usefulness, clarity of demo and write-up.

## Hard requirements (miss any and we are out)

- [ ] OpenClaw does a meaningful part of the work (tools, state, coordinating steps, running a workflow). Not a chatbot wrapper.
- [ ] OpenShell is the sandbox backend for the agent (`@openclaw/openshell-sandbox` plugin).
- [ ] The workflow completes a real task inside the sandbox.
- [ ] The workflow tries, or is pushed to try, something outside its approved permissions, and OpenShell blocks it.
- [ ] Short demo video that shows OpenShell in action: the task succeeding and the block happening.
- [ ] DEV post using the submission template, tag `#openclawchallenge`, North Pole Security section filled in.
- [ ] OpenShell feedback survey submitted before Dec 23, 11:59 PM PST: https://dev.to/survey/openshell-feedback-survey-9c7dbf60
- [ ] Also entered in exactly one main track (the Spark stacks on top of a track prize).
- [ ] Built new for this challenge. Disclose pre-existing work (e.g. OpenFused), model provider, third-party code, and paid services in the post.
- [ ] Entrant is a legal resident of an eligible country.

## OpenShell levers we can use (from the guide)

- Sandbox policy YAML (`plugins.entries.openshell.config.policy`): controls allowed network destinations and which binaries may reach them. This is the main "block" mechanism.
- Providers: credentials live in OpenShell providers, not in sandbox env vars. The agent never sees raw keys.
- Workspace modes: `mirror` (host is source of truth, sync every exec) or `remote` (sandbox is source of truth).
- `.git` and hooks never enter the sandbox. Host repo credentials and history stay on the host.
- `openclaw sandbox explain` and `openshell sandbox get <name> --policy-only` show the effective policy. Useful on camera.
- Optional GPU sandboxes (`gpu: true`).
- Per-agent sandbox config, so one agent can be locked down while another is not.

## What a winning entry likely looks like

Hypotheses, not facts. Check them against past winners and the launch post before we commit.

- The task is something people actually want an agent to do but are scared to let it do unsupervised.
- The block is the point of the demo, not an afterthought. The viewer sees the agent attempt something bad (prompt injection, exfiltration, touching secrets, reaching a host it should not) and sees OpenShell stop it.
- The policy is readable and specific, and the post explains why each rule exists.
- Reproducible: public repo, config files, policy YAML, clear setup.
- Honest OpenShell feedback in the post (it is part of the template).

## Open decisions

- What the real task is.
- Which main track it also enters.
- What the "attack" or out-of-bounds action is in the demo.
- Local OpenShell gateway setup (Docker or Podman) and which model we run.

Next step: brainstorm the project.
