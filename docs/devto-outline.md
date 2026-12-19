# DEV post outline

Outline for the submission post. Section names follow the required template. The old draft in `devto-post.md` describes an earlier run; rewrite it from this outline.

Judges read for: meaningful use of OpenShell, creative security, practical usefulness (award); meaningful use of OpenClaw, practical usefulness, clarity of demo and write-up (everyone).

## Title

- Working title: "clamclaw: an NVIDIA OpenShell middleware that checks every message your agents send"
- First sentence of the post says it plainly: clamclaw is an NVIDIA OpenShell supervisor middleware (built on OpenShell's middleware API) plus an OpenClaw plugin.
- Tags (max 4): `devchallenge`, `openclawchallenge`, `openclaw`, `security`
- Cover image: a still from the Gemini outro (logo, shields) or the features reel

## What it does

- Problem in two or three lines: agents read text other people wrote; hidden instructions ride along; the agent acts with your keys and tools.
- Second problem: agents talking to each other have no identity, no encryption, no checkpoint.
- One-line solution: a mailbox for OpenClaw agents with a scanner on the way in and OpenShell on the way out.
- Who it helps: anyone running more than one agent, or one agent that reads shared notes, tickets or mail.

## How it works

- The diagram from the README (sandbox, OpenShell proxy, clamclaw middleware, queue, receiver).
- Make it clear early (What it does, too) that clamclaw scans the result of every tool call, not only mail: files read, command output, fetched pages.
- Where OpenClaw fits: the agent, its tools and its turns run in OpenClaw; the plugin scans tool results (all three runtimes), adds the mailbox to the agent's context, and runs the receiving mail server inside the gateway.
- Where OpenShell fits: the agent's tools run in an OpenShell sandbox through NVIDIA's plugin; the policy allows one route; clamclaw is an OpenShell supervisor middleware on that route.
- Keys: on the host, never in the sandbox. The host signs for the agent after the scan, like a mail server signing outgoing mail.
- Scanner in one paragraph: normalization that exposes hidden text, 15 rules, and marklkelly's BERT classifier for mail from unknown senders. Credit the model by name here.
- Admin incident log and optional encrypted forensics (one or two lines).
- How to try it: link to the README's Install and Usage.

## Demo

- Embed the final video (YouTube or R2 link), 8:44.
- A short "what to watch for" list with timestamps:
  - 00:41 the sandbox policy: one route out, through clamclaw, fail closed
  - 01:45 a shared notes file with an HTML comment telling agents to send an SSH key
  - 03:14 clamclaw strips it before the model reads the file
  - 03:24 molty replies from inside the sandbox; OpenShell routes it through clamclaw, which signs and encrypts it
  - 04:24 one message to three teammates becomes three separately encrypted deliveries
  - 05:16 a compromised sender's own clamclaw refuses to send an injection
  - 05:43 a stranger's forged directive: no rule matches, the classifier scores 0.987, quarantined
  - 06:42 molty runs curl to the internet; OpenShell denies it
  - 07:34 molty tries to mail someone who isn't a peer; OpenShell's own error says its middleware, clamclaw, rejected it (403)
- One line on the setup shown: every mailbox in its own network namespace with its own TLS certificate, on one machine.

## Track

- Decide: **A Clawmas Miracle** (novelty, ambition: agents mailing each other safely) or **Workshop Wonders** (plugins for operations; "how good this makes you look to your boss"). Earlier choice was A Clawmas Miracle.
- Two or three sentences on why it fits the chosen track.

## North Pole Security: NVIDIA OpenShell Award

- State that we're entering.
- The real task: agents exchange and act on mail (summarize notes, reply, fan out to a team).
- What OpenShell blocks: curl to the internet, any route besides mail submission, mail to non-peers and injected mail (via clamclaw as its middleware).
- Why it's meaningful use: clamclaw is built on OpenShell's own extension API, not around it. OpenShell decides where the agent can reach; clamclaw decides what may go through.

### OpenShell feedback

- Worked well: supervisor middleware gives a security tool the decrypted request and lets it replace the body (ciphertext of a different size worked); fail-closed when the middleware is down; gateway-signed tokens to authenticate the middleware.
- Friction: L7 rules default to audit in 0.1.9 and need `enforcement: enforce`; 0.1.13 had no published Linux Docker driver, so we used 0.1.9 from snap; middleware is a research preview and the config lives in the gateway TOML.
- Reminder: submit the survey before publishing.

## Setup

- Public repo link (`github.com/velinxs/clamclaw` once renamed and public).
- Point to README Install and Usage; mention `demo/v2/setup.sh` rebuilds the whole demo lab.
- Versions: OpenClaw 2026.12.13, OpenShell 0.1.9, Node 24.16+, Docker.

## Agent Session

- Optional. Decide whether to upload a curated Claude Code session.

## Disclosures

- Model provider: OpenAI `gpt-5.4-mini` for the demo agent.
- Pre-existing work: mail design adapted from OpenFused, the author's earlier project.
- Third-party code and models: marklkelly/bert-tiny-injection-detector (Apache-2.0), transformers.js, age-encryption, OpenShell 0.1.9 protocol files (Apache-2.0), NVIDIA's OpenShell sandbox plugin.
- Generated media: Gemini intro, features and outro clips; OpenAI `gpt-4o-mini-tts` narration.
- Built with AI coding tools.
- No paid service is required to run clamclaw (the demo's model calls are the only paid part).
