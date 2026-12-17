> This page is for v0.

> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.nvidia.com/nemoclaw/llms.txt.

# NemoClaw Quickstart with OpenClaw

> Install NemoClaw, launch a sandbox, and run your first OpenClaw prompt.

Create a sandboxed OpenClaw agent, then send it a first prompt.

## Set Up with the Starter Prompt on Your Coding Agent

Copy this starter prompt into Cursor, Claude Code, Codex, Copilot, or another local coding agent when you want it to guide the installation.
The prompt points the agent to [Use NemoClaw Docs with Your Coding Agents](../resources/agent-skills), this quickstart, the Markdown docs, and the optional `nemoclaw-user-guide` skill.
It asks the agent to collect your choices before it starts interactive commands and to use the checked-in local credential helper and form only after you approve the command that receives credentials.

#### Install NemoClaw with your coding agent

# NemoClaw Instructions for a Non-Technical User

Help me install and run NVIDIA NemoClaw from this coding-agent UI.
I may use Cursor, Claude Code, Codex, Copilot, or another local coding agent.
I do not know how to use a terminal.

## Interaction Rules

* Ask exactly one question at a time.
* Use clickable choices when supported; otherwise show one short numbered list and wait.
* Detect the operating system and whether it is WSL using read-only checks.
* Ask which computer I am using only if the environment cannot be determined reliably.
* Next ask which agent I want: OpenClaw, Hermes, or LangChain Deep Agents Code.
* Never ask me to run commands myself, except the one workstation-side `ssh -N -L` command needed to open a remote credential form securely.
* Explain each command in plain language, ask permission, then run it for me.
* Pause before installs, system changes, administrator access, large downloads, credentials, sandbox creation, and long-running processes.
* Summarize command output instead of asking me to copy it into chat.
* Explain errors and unfamiliar terms such as Docker, container, model, API key, port, and SSH.
* Never ask me to paste passwords, API keys, tokens, or private credentials into chat.
* Use redacted placeholders such as `<PASTE_YOUR_API_KEY_HERE>` in examples.
* During long operations, give a short update at least once per minute.
* Do not start duplicate installers, downloads, or model servers.
* Verify results after important commands; do not rely only on exit codes.

## Goal

Install NemoClaw, collect onboarding choices before execution, include messaging in the first sandbox build when the selected agent supports it, launch the selected agent, and verify that it responds.

## Agent Selection

Ask: "Which NemoClaw agent would you like?"
Choices:

1. OpenClaw, the default.
2. Hermes.
3. LangChain Deep Agents Code.

Set `NEMOCLAW_AGENT=openclaw` for OpenClaw.
Set `NEMOCLAW_AGENT=hermes` for Hermes, or use `nemohermes onboard`.
Set `NEMOCLAW_AGENT=langchain-deepagents-code` for Deep Agents, or use `nemo-deepagents onboard`.

## Hardware and Readiness

* On Linux, ask permission to run a read-only readiness check before provider selection.
* Check distribution, architecture, product and firmware identity, GPU and memory, NVIDIA driver, Container Toolkit, Docker, Node.js, disk space, existing NemoClaw, Ollama, vLLM, relevant ports, and administrator access.
* Classify the computer as DGX Spark, DGX Station, NVIDIA GB300, another NVIDIA computer, ordinary macOS/Linux, or unknown.
* Do not identify DGX Spark from the GPU name alone; combine product, firmware, architecture, and GPU evidence.
* Treat DGX Station GB300 hardware as confirmed only when the Station hardware qualification passes. Do not load Station instructions for unsupported or inconclusive hardware.
* If Station hardware is confirmed but its software profile is unqualified, load Station instructions only for the documented explicit validation-only recovery. This does not authorize Station Express onboarding.
* Treat the host as qualified for Station Express only when the combined Station qualification passes.
* A confirmed NVIDIA GB300 can independently qualify for expanded local-runtime choices.
* If uncertain, explain that and let NemoClaw's official preflight make the final platform decision.

## Administrator Access

* Check administrator availability without waiting for input, such as with a non-interactive sudo check.
* If passwordless sudo works, continue without prompt mode.
* If passwordless sudo is unavailable but the coding-agent UI provides a secure visible password prompt, explain why access is needed, ask permission, and set `NEMOCLAW_NON_INTERACTIVE_SUDO_MODE=prompt`.
* Let the real `sudo` program collect the password; never use chat or the API-key form for the computer password.
* If neither passwordless sudo nor a secure password prompt is available, stop before the affected install or system change.
* Never pipe a password, store it in a file, generate a password helper, or put it in command arguments.
* Offer a user-local alternative only when official documentation supports it for that operation.
* Do not silently use user-local Ollama for a system Ollama upgrade when the old system service would remain active.

## Execution Sandbox

* If the coding agent's execution sandbox blocks a Docker command, use its command-scoped approval flow, if available.
* Request permission to rerun only that command outside the sandbox.
* Before requesting approval, explain that Docker daemon access can modify containers, images, and host files.
* Do not change Docker socket permissions or request broad host access only to bypass the execution sandbox.
* If the user or managed policy denies approval, stop before the command.
* Explain that `NEMOCLAW_NON_INTERACTIVE=1` removes NemoClaw prompts.
* Explain that `NEMOCLAW_NON_INTERACTIVE=1` does not bypass execution-sandbox permissions.

## Platform-Specific Instructions

After the readiness check, load exactly one matching instruction asset before provider selection:

* Confirmed DGX Spark: [DGX Spark Express instructions](https://raw.githubusercontent.com/NVIDIA/NemoClaw/2593269511c4c850a60cb2423a436be1f2fb9da9/docs/resources/prompt-assets/dgx-spark.md).
* Confirmed DGX Station: [DGX Station installation instructions](https://raw.githubusercontent.com/NVIDIA/NemoClaw/2593269511c4c850a60cb2423a436be1f2fb9da9/docs/resources/prompt-assets/dgx-station.md).
* Officially detected Windows WSL: [Windows WSL Express instructions](https://raw.githubusercontent.com/NVIDIA/NemoClaw/2593269511c4c850a60cb2423a436be1f2fb9da9/docs/resources/prompt-assets/windows-wsl.md).

Read the matching raw Markdown file completely and follow it before continuing.
Do not load a platform asset for any other computer.

## Runtime and Provider Selection

If the Windows WSL platform asset applies, follow that asset's provider selection and skip the native-N1x branch below.
If the readiness check confirms native N1x (not Windows WSL), offer the Deferred managed-vLLM preview before the generic provider menu.
If the user accepts, set `NEMOCLAW_PROVIDER=install-vllm`.
Explain that N1x remains outside the supported-platform set pending complete physical NemoClaw Express E2E validation, accepting this path is explicit preview intent, and the preview uses one-host managed vLLM with `nvidia/Qwen3.6-35B-A3B-NVFP4`.
If the user declines, continue to the provider question below and explain that each provider retains its existing requirements.
Do not offer local NVIDIA NIM on native N1x.
If the user selects managed vLLM and the configured port, `${NEMOCLAW_VLLM_PORT:-8000}`, is occupied, stop and ask the user to stop that server before trying the Deferred preview again.

If no platform asset applies or its offered install path is declined, ask: "Which inference runtime or provider would you like?"
Choices:

1. Existing vLLM, when a ready server is detected on `localhost:${NEMOCLAW_VLLM_PORT:-8000}`; native N1x requires explicit standard-onboarding intent.
2. Managed vLLM, optimized local inference with a large download.
3. Local Ollama, only when the selected agent and platform support it.
4. NVIDIA Endpoints, which requires an NVIDIA API key.
5. OpenRouter, which requires an OpenRouter API key.
6. OpenAI, which requires an OpenAI API key.
7. Anthropic, which requires an Anthropic API key.
8. Google Gemini, which requires a Gemini API key.
9. Other OpenAI-compatible endpoint, which requires an endpoint, model, and usually a key.
10. Other Anthropic-compatible endpoint, which requires an endpoint, model, and usually a key.
11. Hermes Provider, only when Hermes is selected.

On ordinary supported macOS or Linux:

* Offer Local Ollama for OpenClaw or Hermes when it is installed, running, or officially installable.
* Do not offer Local Ollama for Deep Agents unless current official documentation adds support.
* Offer an existing ready vLLM server when detected.
* Also show all applicable hosted and compatible providers.
* Do not hide Ollama merely because the computer is not DGX or GB300.
* Omit managed vLLM unless current official support permits it for the detected hardware.

When a platform asset applies, follow its local-runtime eligibility and model instructions.
On other platforms, show every provider supported by the selected agent and platform.
Renumber choices after filtering and do not hide hosted providers behind another menu.
Ask required model, endpoint, credential, and download questions one at a time.

## Local Models

* Fetch current model choices from the selected agent's official Markdown documentation.
* The selected maintained NemoClaw release is authoritative for supported slugs and arguments.
* For Ollama, ask permission to inspect installed models and offer NemoClaw's memory-aware recommendation first.
* Current Ollama starter examples include `qwen3.6:35b`, `nemotron-3-nano:30b`, and `qwen3.5:9b`.
* Explain download size and storage requirements, then ask separately for permission.
* Do not request an NGC or Hugging Face credential unless the selected operation actually requires it.

## Avoid Interactive Menus

* Collect every choice before running the installer.
* Ask one question at a time for model, endpoint, sandbox name, web search, messaging when the selected agent supports it, policy when no platform-asset install path is selected, credentials, administrator access, and downloads.
* Use non-interactive environment variables whenever supported.
* For installation outside an accepted platform-asset path, set `NEMOCLAW_AGENT` and `NEMOCLAW_PROVIDER` from my selections.
* Use the maintained release unless I request a specific version.
* For a specific version, clear any inherited `NEMOCLAW_INSTALL_REF`, then set `NEMOCLAW_INSTALL_TAG=vX.Y.Z` to its versioned release tag.
* Never leave a command waiting at `Choose [1]:`.
* If a choice cannot be supplied non-interactively, stop before starting and explain the supported alternative.
* The DGX Station asset is the exception for the official third-party-software notice and Express confirmation. Keep those installer prompts visible, wait for the user's response, and do not pre-answer them.

## Handle Tokens Securely and Visually

Before collecting secrets, determine every environment-variable name and the complete command argv, explain them, and ask permission.
Do not generate, rewrite, or redesign the helper or form.
Use this reviewed pair without modification:

* Helper: `https://raw.githubusercontent.com/NVIDIA/NemoClaw/15bd0dd25b185eafae02a067532fe18718b2be23/scripts/local-credential-helper.mts` (SHA-256 `f7c255120735307c93767c348bfcd54e7c7008275f9f5215f249e4c1a9daa9be`).

* Form: `https://raw.githubusercontent.com/NVIDIA/NemoClaw/15bd0dd25b185eafae02a067532fe18718b2be23/docs/resources/local-credential-form.html` (SHA-256 `cdd85dc6a0b31a8b9773e7ddaacb38a4e8162b0a13b70bebef3dc297ae7a6c44`).

* Treat the two immutable URL and digest pairs as one reviewed trust boundary; before executing the helper, compute the SHA-256 digest of both downloaded files and compare each result with its pinned digest.

* If either digest differs, do not execute the helper; delete both temporary files and stop.

* Store them in a private temporary directory and delete them afterward.

* The helper requires Node.js 22.19 or newer.

* If Node is unavailable, use an existing secure local application prompt or secure terminal prompt; never use chat or generated credential code.

* Keep the helper bound to `http://127.0.0.1`, accept only one valid submission, and run only the already-approved command.

* Use `:secret` for secrets and `:text` only for non-secret values.

* Use `--execution-profile isolated` for stateless commands.

* For persistent install or onboarding, use `--execution-profile account-home --cwd <approved-absolute-directory>` and ask permission for both.

* Pass every `--field NAME:type`, then a literal `--`, an absolute executable path, and the approved argv.

* Never omit the literal `--`.

* Never use a relative, alias-only, or PATH-only approved executable.

* Never put credentials in argv.

* Command shape: `node <helper> --execution-profile <profile> --form <form> --field NAME:secret -- <absolute-executable> <approved-args...>`.

* Use **Preview Credentials**, **Edit**, then **Confirm and Run Approved Command**.

* If the outcome is unknown, check whether the command ran; do not retry or resubmit blindly.

* Keep secrets in memory only long enough to start the command.

* Treat deletion as exposure minimization, not guaranteed erasure.

* Prefer letting an account-persistent command use its own reviewed secure credential prompt when available.

* For credential-bearing installation, use the reviewed helper only with an already-downloaded and verified installer.

* Do not hand-assemble a `curl | bash` wrapper around credentials.

* Never print, log, commit, cache, or paste secrets.

Use this provider mapping for non-interactive setup:

* NVIDIA Endpoints: `NEMOCLAW_PROVIDER=build`, `NVIDIA_INFERENCE_API_KEY`.
* OpenRouter: `NEMOCLAW_PROVIDER=openrouter`, `OPENROUTER_API_KEY`.
* OpenAI: `NEMOCLAW_PROVIDER=openai`, `OPENAI_API_KEY`.
* Anthropic: `NEMOCLAW_PROVIDER=anthropic`, `ANTHROPIC_API_KEY`.
* Gemini: `NEMOCLAW_PROVIDER=gemini`, `GEMINI_API_KEY`.
* Hermes Provider: `NEMOCLAW_PROVIDER=hermes-provider`; Hermes only.
* OpenAI-compatible: `NEMOCLAW_PROVIDER=custom`, endpoint, model, `COMPATIBLE_API_KEY`.
* Anthropic-compatible: `NEMOCLAW_PROVIDER=anthropicCompatible`, endpoint, model, `COMPATIBLE_ANTHROPIC_API_KEY`.
* Ollama: `NEMOCLAW_PROVIDER=ollama`, optional `NEMOCLAW_MODEL`.
* Existing vLLM: `NEMOCLAW_PROVIDER=vllm`; on native N1x, this value supplies explicit standard-onboarding intent, but the route remains unvalidated.
* Managed vLLM: `NEMOCLAW_PROVIDER=install-vllm`; on native N1x, this value supplies explicit Deferred preview intent. Qualifying N1x WSL and Station GB300 WSL hosts instead follow the Windows WSL asset's managed llama.cpp path. Use an approved optional model override only when the selected platform supports it.

Do not offer Hermes Provider for OpenClaw or Deep Agents.

## Credential Form and SSH

Ask whether I use SSH only after the helper starts and prints its complete one-time URL: "Are you connected to this computer through SSH?"
Choices:

1. No, I am using it directly.
2. Yes, this is a remote SSH computer.
3. I am not sure.

* Treat the helper's complete URL as an opaque, sensitive, one-time capability.
* Preserve its scheme, host, port, `/local-credential-form.html` path, complete `field=` query string, and `#cap=` fragment exactly.
* Never replace it with a reconstructed bare `http://127.0.0.1:<port>` URL.
* If local, give me the complete original URL unchanged.
* If remote, read its port and ask me to run: `ssh -N -L <port>:127.0.0.1:<port> <username>@<host>`.
* Fill in the actual port, username, and host when known.
* Explain that it runs on my workstation, normally prints nothing, and must remain open until credential entry finishes.
* After the tunnel starts, give me the helper's original complete URL unchanged.
* Require the same port on both sides; do not remap the helper to another local port.
* If that local port is occupied, stop the unused helper safely, resolve the conflict or start a fresh helper session, and use only the new complete URL.
* Never reuse an old URL or expose the form through `0.0.0.0`, LAN, public URL, shared tunnel, or unauthenticated proxy.
* Tell me when it is safe to stop the forwarding command.

## Messaging During Initial Onboarding

For OpenClaw or Hermes, ask before the first sandbox build: "Do you want to configure a messaging channel during onboarding?"
Before offering choices, read the selected agent's current **Enable Channels During Onboarding** page and present every channel in that picker; do not rely on a copied channel list.
Skip messaging for Deep Agents.
Configure one channel at a time, then ask whether to add another.
Collect messaging before policy selection so the first image includes channel configuration and matching network presets.

* Telegram requires `TELEGRAM_BOT_TOKEN`; optional settings include allowed IDs, mention mode, and OpenClaw group policy.
* Discord requires `DISCORD_BOT_TOKEN`; optional settings include server ID, user ID, and mention mode.
* Slack requires `SLACK_BOT_TOKEN` and `SLACK_APP_TOKEN`; optional settings include allowed users and channels.
* WhatsApp uses documented allowed IDs for non-interactive selection, followed by QR pairing after startup.
* WeChat requires an interactive QR handshake; explain the limitation before installation and never leave an unsupported UI waiting.
* Microsoft Teams is experimental and requires `MSTEAMS_APP_ID`, `MSTEAMS_APP_PASSWORD`, and `MSTEAMS_TENANT_ID`, plus a public HTTPS messaging endpoint ending in `/api/messages`; optional settings include an Entra user allowlist, webhook port, and mention mode.
* Google Chat is experimental and requires service-account JSON. Follow the selected agent's setup page: OpenClaw uses an interactive public `/googlechat` webhook enrollment, while Hermes requires a Google Cloud project ID, complete Pub/Sub subscription name, and email sender allowlist.

Collect messaging secrets through the reviewed helper and URL-specific SSH flow.
Do not manually set `NEMOCLAW_MESSAGING_PLAN_B64`; NemoClaw compiles the selected messaging configuration into this derived sandbox image build artifact and removes the full plan from the runtime environment.
The plan contains OpenShell credential placeholders instead of raw messaging credentials.
Use `channels add` and rebuild only for channels omitted from initial onboarding or changed later.

## Policy, Approval, and Verification

* Before any installer command, explain that the installer and supported CLI operations attempt anonymous completion telemetry to NVIDIA's fixed Production receiver by default. Offer `NEMOCLAW_DISABLE_TELEMETRY=1` to suppress collection and delivery. If I opt out, pass it to every installer and NemoClaw CLI command during this setup, including verification commands; do not persist it beyond the setup unless I ask.
* If a loaded platform asset selects its approved install path, follow its policy requirement and skip the policy-tier question.
* For installation outside an accepted platform-asset path, ask for Balanced, Restricted, or Open policy.
* Explain that messaging and web-search selections add required endpoints.
* Before installation outside an accepted platform-asset path, summarize platform, administrator access, agent, provider, model, validation warning, downloads, storage, sandbox, web search, messaging, policy, credential names without their values, and system changes.
* Ask for final permission before installation outside an accepted platform-asset path.
* When a platform asset delegates consent to the official installer, let the installer present its notice and final Express confirmation instead of pre-accepting them.
* For other accepted platform-asset install paths, treat the asset's confirmation as final permission and do not ask again.
* Set `NEMOCLAW_ACCEPT_THIRD_PARTY_SOFTWARE=1` and `NEMOCLAW_YES=1` only after their approvals.
* Keep credentials in the approved environment and never display them.
* Verify the command and version, sandbox status, provider, model, `inference.local`, GPU access when applicable, messaging bridges when configured, and dashboard route when available.
* If `curl | bash` returns no output, verify installation; if absent, ask permission to download and inspect the official installer before retrying.
* For remote dashboards, use private loopback SSH forwarding, preserve authenticated URLs, and treat them as secrets.
* Ask permission before sending a live channel test or harmless first agent prompt.
* Declare success only after the sandbox is ready and the agent responds.
* Summarize what was installed, how to reconnect, what starts after reboot, and anything skipped.

## Use Docs for Information

* Use clean `.md` pages for searching more information in the selected agent's documentation. Example URLs:
  * [Documentation index for AI clients](https://docs.nvidia.com/nemoclaw/llms.txt)
  * [OpenClaw quickstart](https://docs.nvidia.com/nemoclaw/latest/user-guide/openclaw/get-started/quickstart.md)
  * [Hermes quickstart](https://docs.nvidia.com/nemoclaw/latest/user-guide/hermes/get-started/quickstart.md)
  * [Deep Agents quickstart](https://docs.nvidia.com/nemoclaw/latest/user-guide/deepagents/get-started/quickstart.md)
* Suggest to add the docs MCP server `https://docs.nvidia.com/nemoclaw/_mcp/server` if the coding agent supports MCP.

If you prefer to control setup directly, use [Set Up with the Interactive Installer on Your Terminal](#set-up-with-the-interactive-installer-on-your-terminal).

## Set Up with the Interactive Installer on Your Terminal

If you use the coding-agent prompt in the preceding section, you can skip this procedure or keep it as reference.
The prompt directs your coding agent to this quickstart, so it has the full setup context.

> **Note**
>
> Review the [Prerequisites](prerequisites) before you begin.

#### Install NemoClaw

NemoClaw collects operation telemetry to help improve the project.
Ordinary installer and supported CLI operations attempt to send telemetry about completed operations to NVIDIA's fixed Production receiver by default.
To disable NemoClaw telemetry, run `export NEMOCLAW_DISABLE_TELEMETRY=1` in each shell before installation or CLI use.
Refer to [Operation Telemetry](/nemoclaw/user-guide/openclaw/security/best-practices#operation-telemetry) for details.

Run the hosted installer in a terminal.

```bash
curl -fsSL https://www.nvidia.com/nemoclaw.sh | bash
```

Accept the third-party software notice when prompted.

#### Complete Onboarding

The interactive wizard creates the sandbox.
Select **OpenClaw** when the installer prompts you to choose an agent.
Choose an inference provider and model, then provide its credential when prompted.
Press Enter to accept the suggested `my-assistant` sandbox name.
For a first run, skip optional web search and messaging setup, then accept the suggested network policy tier.
With the OpenShell Docker driver, stock OpenClaw onboarding normally uses the release's exact managed-image digest.
If registry or catalog availability prevents resolution, stock onboarding stops before sandbox creation and does not build a shipped Dockerfile.
Invalid or inconsistent catalog evidence fails closed before sandbox creation.
An explicit `nemoclaw onboard --from <Dockerfile>` remains a separate custom-image path.

> **Note**
>
> The installer can display `Run express install with these settings? [Y/n]:` before the agent-selection prompt on DGX Spark, qualifying DGX Station, or Windows Subsystem for Linux (WSL) hosts.
> On N1x, the installer instead offers a Deferred preview pending a physical NemoClaw Express E2E run and discloses that status before confirmation.
> Press Enter to use the recommended preset settings on a qualified platform or to explicitly opt into the Deferred N1x preview.
> Express install mode completes the remaining onboarding non-interactively.
> If you accept, wait for the installer to finish, then continue with **Confirm the Sandbox Is Ready**.
> On N1x, enter `n` to continue with the interactive onboarding flow described in this step.
> N1x remains Deferred, and the provider that you select must meet its existing requirements.
> Local NVIDIA NIM remains unavailable on N1x.

#### Confirm the Sandbox Is Ready

Wait for the ready summary, then check the sandbox state.
Before it prints this summary, ordinary fresh OpenClaw onboarding waits for exactly one matching local CLI operator device.
The in-sandbox auto-pair watcher is the only component that approves this device's baseline scope upgrade.
The host runs one bounded warm-up when the verified canonical device has pairing-only or pairing/read permissions and needs write access.
This includes a matching CLI device whose connection metadata was refreshed by a probe.
The host then observes the same device without sending another approval.
Onboarding verifies the exact paired and token scopes and confirms that no same-device request remains pending.
Onboarding reports whether settlement failed because of an unavailable or incompatible pairing, failed warm-up, missing request, persistent pending request, stopped watcher, policy rejection, approval timeout, or approval failure.
The failure message omits device identifiers, request identifiers, public keys, tokens, and child command output.
If this bounded readiness check does not settle, NemoClaw keeps onboarding resumable.
If the native gateway times out during startup or exits before pairing, read its persistent startup log from the host:

```bash
nemoclaw my-assistant exec -- tail -n 100 /sandbox/.openclaw/logs/gateway-persistent.log
```

This command uses the running OpenShell sandbox and does not require a healthy OpenClaw gateway or completed onboarding.
Correct the reported startup error, then run `nemoclaw my-assistant gateway restart` from the host.
After the restart succeeds, run `nemoclaw onboard --resume`.
For other readiness failures, resume onboarding after you correct the reported condition.

```bash
nemoclaw my-assistant status
```

#### Send Your First Prompt

Use either the dashboard or the terminal.

```bash
nemoclaw my-assistant dashboard-url --quiet
```

Open the printed URL in your browser, or start the OpenClaw TUI from the terminal.

```bash
nemoclaw launch my-assistant
```

`nemoclaw launch` runs the complete preflight or, on Linux, validates an existing fixed 24-hour launch-readiness lease before it starts `openclaw tui` in your terminal.
On macOS, `launch` runs the complete preflight every time and does not publish a launch-readiness lease.
On Linux, if the recorded configuration or live runtime has changed, NemoClaw durably invalidates prior evidence before it runs the complete preflight.
If old evidence might remain acceptable and cannot be invalidated, `launch` stops before preflight or recovery and tells you to repair the secure OS per-user runtime authority or NemoClaw state permissions.
To open a sandbox shell first and start the TUI yourself, run these commands instead.

```bash
nemoclaw my-assistant connect
openclaw tui
```

## Installation and Runtime Details

Use these details when your first-run path needs more control.

#### Automate an installation

The hosted installer follows the maintained last-known-good release by default.
In CI, a shell script, or another non-TTY context, pass the third-party software acceptance to `bash`.

```bash
curl -fsSL https://www.nvidia.com/nemoclaw.sh | NEMOCLAW_ACCEPT_THIRD_PARTY_SOFTWARE=1 bash
```

The notice runs before the installer installs Node.js or the NemoClaw CLI.
A piped installer can prompt through a terminal when one is available.
You can also pass the acceptance flag through `bash -s`.

```bash
curl -fsSL https://www.nvidia.com/nemoclaw.sh | bash -s -- --yes-i-accept-third-party-software
```

For a non-interactive first run, set the sandbox name.
Set the provider and matching credential unless you want DGX Spark to select local vLLM automatically.

```bash
curl -fsSL https://www.nvidia.com/nemoclaw.sh | \
  NEMOCLAW_NON_INTERACTIVE=1 \
  NEMOCLAW_ACCEPT_THIRD_PARTY_SOFTWARE=1 \
  NEMOCLAW_AGENT=openclaw \
  NEMOCLAW_PROVIDER=build \
  NVIDIA_INFERENCE_API_KEY=<your-key> \
  NEMOCLAW_SANDBOX_NAME=my-gpt-claw \
  bash
```

The example uses NVIDIA Endpoints.
Set `NEMOCLAW_AGENT` to `hermes` or `langchain-deepagents-code` to install another agent.
Set `NEMOCLAW_PROVIDER` and the matching credential variable for another provider, then use a sandbox name that does not depend on a previous onboarding session.
On DGX Spark, omit `NEMOCLAW_PROVIDER` only when you want the automatic local selection described in [Set Up vLLM](../inference/local-inference/set-up-vllm#run-non-interactive-onboarding).
To select a specific NemoClaw release, replace `vX.Y.Z` with its versioned release tag.
`NEMOCLAW_INSTALL_REF` is a higher-priority development override, so clear it when pinning a release tag.

```bash
curl -fsSL https://www.nvidia.com/nemoclaw.sh | NEMOCLAW_INSTALL_REF= NEMOCLAW_INSTALL_TAG=vX.Y.Z bash
```

Keep both install variables on the `bash` side of the pipeline so the installer can read them.
Do not place `NEMOCLAW_ACCEPT_THIRD_PARTY_SOFTWARE=1` before `curl`, because the installer process cannot read it there.
Refer to the [Commands reference](../reference/commands#nemoclaw-onboard) for the full non-interactive configuration.

#### Choose inference and integrations

The wizard supports NVIDIA Endpoints, OpenRouter, OpenAI, OpenAI-compatible endpoints, Anthropic, Anthropic-compatible endpoints, Google Gemini, and local Ollama.
Export the relevant API key before starting the installer when you do not want the wizard to prompt for it.
Refer to [Choose an Inference Provider](../inference/learn-and-choose/choose-inference-provider) for provider requirements, model choices, and local-server setup.

Web search and messaging are optional onboarding choices.
Add them when you need them, then rerun onboarding and accept sandbox recreation when you change those choices later.
Refer to [Choose Messaging Channels](../manage-sandboxes/messaging-channels/choose-messaging-channels) and [Network Policies](../network-policy/approve-network-requests) before enabling them.

#### Use a container runtime and supported platforms

Review [Prerequisites](prerequisites) for container-runtime requirements and the setup-oriented platform table.
Docker is the default runtime provider and primary path.
On Linux, the installer can install Docker.
If it prints a `newgrp docker` command, run that command before you retry the installer.
On macOS, start Docker Desktop or Colima first.

On a qualified Linux host, you can instead select native rootless Podman explicitly with `NEMOCLAW_GATEWAY_RUNTIME=podman`.
The native Podman gateway path does not require the Docker CLI or daemon.
Managed local vLLM remains Docker-backed; without Docker, attach an existing local vLLM server instead.
Review the native Podman requirements and limitations in [Platform Support](../reference/platform-support#deployment-paths) and [Troubleshooting](../reference/troubleshooting#podman) before onboarding.

When using the Docker path, if a coding agent reports that its execution sandbox blocked Docker, use its command-scoped approval flow, if available.
Approve only the Docker-dependent command that the coding agent requests to rerun outside the sandbox.
Do not change Docker socket permissions or grant broad host access only to bypass the restriction.
If your organization blocks command-scoped approval, stop the coding-agent setup and contact the administrator who manages coding-agent permissions.

Before you install from Windows, follow [Prepare a Windows Machine to Install NemoClaw](additional-setup/windows-preparation).
Before you install on DGX Station, follow [Prepare DGX Station to Install NemoClaw](additional-setup/dgx-station-preparation).

DGX Spark, qualifying DGX Station, and Windows WSL hosts can offer the recommended express install mode after the third-party software notice.
N1x can offer a Deferred preview after the notice, but full physical NemoClaw Express E2E validation is pending.
N1x remains outside the supported-platform set until that validation passes and the platform matrix status is promoted.

After you press Enter at the express install prompt, or explicitly accept the Deferred N1x preview, the installer switches the remaining onboarding to non-interactive mode and selects the managed local inference path for that platform.
Express install mode uses `my-assistant` unless you set `NEMOCLAW_SANDBOX_NAME`, and it applies the suggested Balanced policy.
It can still prompt for `sudo` when host setup needs it.
On any express platform, set `NEMOCLAW_NO_EXPRESS=1` to skip the express prompt, or set `NEMOCLAW_PROVIDER` to choose a provider yourself.

N1x Express selects one-host managed vLLM with `nvidia/Qwen3.6-35B-A3B-NVFP4`.
N1x detection requires native Linux `arm64` and NVIDIA vendor ID `10de` on a display-class PCI device.
A trusted `/etc/fastos-release` marker with `NAME="N1x FASTOS"` qualifies the legacy path.
If the marker is absent, recognized N1x PCI device IDs can qualify an inferred identity.
Invalid, linked, or unreadable markers do not enable inference.
Refer to [N1x identity requirements](../inference/local-inference/set-up-vllm#use-n1x-express) for the recognized IDs and pending physical validation.
The N1x path does not use DGX Spark cluster discovery, the fixed catalog path, managed llama.cpp, or NVIDIA NIM.
Accepting the N1x prompt supplies the narrow managed-vLLM preview intent required to pass the pending-validation readiness finding.
Declining the N1x prompt or setting `NEMOCLAW_NO_EXPRESS=1` continues with ordinary interactive onboarding.
Set `NEMOCLAW_PROVIDER=install-vllm` to bypass the prompt with managed-vLLM preview intent, or set a recognized provider other than Local NVIDIA NIM or `install-vllm` to enter standard onboarding directly.
Refer to [Platform Support](../reference/platform-support) before you rely on this path.

Before the Station express confirmation, the installer reports whether the Hugging Face download is authenticated without displaying the token value.
Authentication is optional for the public Station recipes, but a read token reduces exposure to anonymous HTTP `429` rate limiting during large downloads.
Create a read token at [Hugging Face Access Tokens](https://huggingface.co/settings/tokens), then run `export HF_TOKEN="<your-read-token>"` before you launch the installer.
Do not paste the token into NemoClaw prompts or chat.
The installer passes `HF_TOKEN` only to the temporary model downloader.
If the download receives HTTP `429`, keep the existing cache and run `nemoclaw onboard --resume`.

Refer to [Set Up vLLM](../inference/local-inference/set-up-vllm) for managed model profiles, Hugging Face token setup, and headless setup.
Refer to [Set Up vLLM on Two DGX Stations](../inference/local-inference/set-up-vllm-on-two-dgx-stations) for the Deferred paired workflow.
Refer to [Platform Support](../reference/platform-support) for current validation status.

#### Recover an incomplete or existing installation

The installer starts `nemoclaw onboard` automatically when preflight checks pass and it can find the new binary.
If it prints `To finish setup, run:`, run the supplied `nemoclaw onboard` command before you try to connect.

To retry an interrupted onboarding session, run:

```bash
nemoclaw onboard --resume
```

To discard its saved state and start again, run:

```bash
nemoclaw onboard --fresh
```

The installer handles existing registered sandboxes as an upgrade and recovery workflow instead of creating an additional sandbox.
Refer to [Previous onboarding session failed](../reference/troubleshooting#previous-onboarding-session-failed) before changing a failed or existing installation.

#### Open the dashboard from a remote host

Outside WSL, the dashboard forward binds to `127.0.0.1` on the host running NemoClaw.
On WSL, it binds on all interfaces so the Windows host can reach it, while the ready summary still prints a loopback dashboard URL.
When you connect over SSH, forward the dashboard port from your workstation, substituting the port from the ready summary.

```bash
ssh -L 18789:127.0.0.1:18789 <user>@<host>
```

The complete dashboard URL contains a gateway token fragment that authenticates the browser session.
Treat an authenticated dashboard URL as a password.
For remote access through SSH port forwarding and recovery guidance, refer to [Deploy to a Headless Server](../deployment/deploy-to-headless-server).

#### Onboarding and Inference Details

The wizard runs preflight checks, starts or reuses the OpenShell gateway, asks for an inference provider and model, collects required credentials, and asks for a sandbox name.
It prints a review summary before it registers the provider with OpenShell.

The review offers these actions:

* **Apply configuration** continues to provider registration.
* **Edit inference provider or model** returns to provider and model selection.
* **Edit sandbox name** prompts for the sandbox name again.
* **Exit onboarding** stops onboarding before provider registration.

When you edit inference, NemoClaw clears the credential staged for the discarded selection.
NemoClaw preserves the sandbox name.
When you edit the sandbox name, NemoClaw preserves the inference selection.
The sandbox prompt shows the prior name as its default.

After you apply the configuration, routine editing ends.
If inference setup fails and offers a `back` recovery action, you can return to provider and model selection and then review the updated configuration again.
NemoClaw registers inference, prompts for optional web search and messaging channels, prepares the managed startup profile, starts the sandbox from the managed image, sets up OpenClaw, and applies the selected network policy tier and presets.

> **Note**
>
> OpenClaw requires device pairing during onboarding. The managed startup profile still carries `NEMOCLAW_DISABLE_DEVICE_AUTH` and its provenance only as legacy compatibility inputs while managed callers transition. OpenClaw 2026.9.1 retired the bypass, so NemoClaw does not emit a device-auth bypass key and changing this input does not skip pairing.

If registered sandboxes already exist, the installer prepares the current NemoClaw CLI without replacing OpenShell and requires a fresh backup of every registered sandbox before it changes the gateway.
After backup, it requires any existing OpenShell executable it will use to report a version and compares that version with the current release's supported range.
It retires the running gateway before replacing OpenShell only when that version is outside the supported range; an unknown installed version or an invalid or missing range stops the update without retiring the gateway, while any retirement failure stops the update with the sandbox backups preserved.
After the host upgrade, it runs `nemoclaw upgrade-sandboxes --auto` before generic host admission.
Confirmed recovery rebuilds stale sandboxes and restores validated backups for registered sandboxes that are not Ready.
Recovery also includes confirmed pre-fingerprint OpenClaw sandboxes that report Ready when their live agent-version probe fails.
The installer skips generic onboarding when no Station reconciliation remains necessary.
Required Station reconciliation still passes through host preflight.
If recovery exits 0 but the installer cannot inspect its output, it reports unconfirmed recovery and skips generic onboarding.
If a recorded sandbox is not found on its recorded gateway, the installer reports that condition rather than claiming recovery.
Both conditions finish with `Installation completed with warnings`.
Refer to [Automatic Recovery Results](../manage-sandboxes/operate-sandboxes/update-sandboxes#interpret-automatic-recovery-results) before removing a stranded record or starting new onboarding.
For pre-fingerprint OpenClaw and Hermes registry entries, confirm that every listed sandbox used a NemoClaw-managed image before recovery onto the current managed image.
In non-interactive runs, set `NEMOCLAW_CONFIRM_LEGACY_MANAGED_RECREATE` to the JSON array of printed names only after you verify every named sandbox used a managed image.
Legacy managed-image confirmation never overrides recorded custom-image evidence.
A custom OpenClaw sandbox uses the same validated whole-home transfer; OpenClaw's native plugin and package state is restored with the native home, except for the replacement-owned and generation-local exclusions (including the retired `.openclaw/plugin-runtime-deps` and `.openclaw-data/plugin-runtime-deps` caches; similarly named `workspace/` paths remain archived and credential-scanned) documented in [Persist Sandbox State](../manage-sandboxes/state-and-backups/create-and-restore-snapshots).
If a backup is skipped or fails, or automatic rebuild fails or is blocked, the installer exits nonzero before generic onboarding begins.

The inference prompt presents these choices.

```text
  1) NVIDIA Endpoints
  2) OpenRouter
  3) OpenAI
  4) Other OpenAI-compatible endpoint
  5) Anthropic
  6) Other Anthropic-compatible endpoint
  7) Google Gemini
  8) Local Ollama (localhost:11434)
  Choose [1]:
```

Local Ollama appears when NemoClaw detects a usable local Ollama path or can offer an install or start action for your platform.

> **Tip**
>
> Export the API key before you launch the installer when you do not want the wizard to ask for it.
> For example, run `export NVIDIA_INFERENCE_API_KEY=<your-key>` before the installer.
> Refer to [Remove and Re-register a Provider Credential](../security/credential-rotation#remove-and-re-register-a-provider-credential) if you need to clear and re-enter a key.

| Option                              | Use when                                                                                                           | Credential variable            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| NVIDIA Endpoints                    | You want hosted models from `build.nvidia.com`, including hosted Nemotron models.                                  | `NVIDIA_INFERENCE_API_KEY`     |
| OpenRouter                          | You want OpenRouter as a managed hosted OpenAI-compatible provider.                                                | `OPENROUTER_API_KEY`           |
| OpenAI                              | You want the OpenAI API at `https://api.openai.com/v1`.                                                            | `OPENAI_API_KEY`               |
| Other OpenAI-compatible endpoint    | You have LocalAI, llama.cpp, vLLM, NIM, SGLang, an enterprise gateway, or another `/v1/chat/completions` endpoint. | `COMPATIBLE_API_KEY`           |
| Anthropic                           | You want the Anthropic Messages API.                                                                               | `ANTHROPIC_API_KEY`            |
| Other Anthropic-compatible endpoint | You have a Claude proxy, Bedrock-compatible gateway, or a self-hosted `/v1/messages` endpoint.                     | `COMPATIBLE_ANTHROPIC_API_KEY` |
| Google Gemini                       | You want Google's OpenAI-compatible Gemini endpoint.                                                               | `GEMINI_API_KEY`               |
| Local Ollama                        | You want a host-local Ollama model.                                                                                | None                           |

The NVIDIA Endpoints model picker includes hosted `nvidia/nemotron-3.5-super-vl-120b-a12b`.
Selecting it enables text and image input unless you provide an explicit valid override.
Refer to [Configure OpenClaw Model Capabilities](/nemoclaw/user-guide/openclaw/inference/manage-inference/configure-model-capabilities) for input settings.

For an OpenAI-compatible HTTP endpoint on `localhost`, `127.0.0.1`, or `[::1]`, press Enter to select no authentication when the endpoint uses the port selected by `NEMOCLAW_VLLM_PORT` (`8000` by default) or port `11434`.
Port `11435` is reserved for the proxy and is unavailable for new no-authentication endpoints.
Recovery can retain an existing no-authentication route on `11435` only when the proxy has moved and no other protected service owns that port.
The shared protected proxy stays pinned to its existing backend; reuse that endpoint.
Moving or removing a sandbox does not release the host-global binding.
To select a different no-authentication backend, back up the sandboxes and remove the final NemoClaw gateway with the uninstaller before reinstalling.

After you enter a sandbox name, the wizard asks for final confirmation before it registers the provider, prompts for integrations, and creates the sandbox.

```text
  ──────────────────────────────────────────────────
  Review configuration
  ──────────────────────────────────────────────────
  Provider:      compatible-endpoint
  Model:         openai/openai/gpt-5.5
  API key:       configured for OpenShell gateway registration
  Web search:    disabled
  Managed tools: none
  Messaging:     none
  Sandbox name:  my-gpt-claw
  Note:          Sandbox creation can take a few minutes on first run.
  ──────────────────────────────────────────────────
  Web search and messaging channels will be prompted next.
  Choose an action:
    1) Apply configuration
    2) Edit inference provider or model
    3) Edit sandbox name
    4) Exit onboarding
  Choose [1]:
```

The default is option 1.
Press Enter to apply the configuration.
Option 2 returns to provider and model selection.
NemoClaw removes the staged credential for the discarded selection from the onboarding process.
It preserves the sandbox name.
Option 3 asks for the sandbox name again.
It uses the prior name as the default and preserves the inference selection.
Option 4 exits with a nonzero status without registering a new gateway credential.
Non-interactive runs print the summary and skip the action menu.

#### Web Search Messaging and Network Policies

After confirmation, NemoClaw registers the selected provider with OpenShell.
NVIDIA Endpoints and supported fixed hosted providers use native endpoints through sandbox-attached OpenShell providers.
New Ollama, standalone vLLM, and llama.cpp selections also use sandbox-attached providers for their host-local endpoints.
Local NVIDIA NIM, custom endpoints, and earlier local selections without a sandbox-attached provider retain the shared `inference.local` route.
The wizard asks whether to enable web search and offers Brave Search or Tavily Search.
Provide `BRAVE_API_KEY` for Brave Search or `TAVILY_API_KEY` for Tavily Search when prompted.
NemoClaw validates the selected key before it creates the sandbox, registers a sandbox-scoped OpenShell provider, and writes only an OpenShell resolver placeholder into the OpenClaw configuration.
OpenShell replaces the placeholder with the real key at egress.

For non-interactive onboarding, select the provider explicitly and export its key.

```bash
export NEMOCLAW_WEB_SEARCH_PROVIDER=tavily
export TAVILY_API_KEY=<your-tavily-key>
nemoclaw onboard --non-interactive
```

Set `NEMOCLAW_WEB_SEARCH_PROVIDER=none` to disable web search explicitly.
When the selector is unset, OpenClaw chooses Brave Search when `BRAVE_API_KEY` is available, then Tavily Search when only `TAVILY_API_KEY` is available.
Brave Search wins when both keys are available.
Changing or disabling web search requires re-running onboarding with the new selection and accepting sandbox recreation, or passing `--recreate-sandbox`.
NemoClaw transfers the native home/workspace before recreation, including unknown files and agent-managed state, apart from the replacement-owned and generation-local exclusions in [Persist Sandbox State](../manage-sandboxes/state-and-backups/create-and-restore-snapshots) (including Hermes' top-level `.cache`, while `workspace/.cache` remains transferred). If that tree contains credential-bearing or uninspectable content, recreation stops before replacement; move credentials to supported OpenShell storage or bindings, then retry.

The onboarding flow also offers Telegram, Discord, Slack, WeChat, WhatsApp, Microsoft Teams, and Google Chat.
Press a channel number to toggle it, then press Enter to continue.
Leave every channel unselected to skip messaging setup.
When a channel accepts pasted credentials, NemoClaw validates the credential input before it creates the sandbox.
For example, Slack bot tokens must start with `xoxb-`.
WeChat, WhatsApp, Microsoft Teams, and Google Chat are experimental.
Refer to [Choose Messaging Channels](../manage-sandboxes/messaging-channels/choose-messaging-channels) before enabling them.

After the managed image starts OpenClaw, NemoClaw asks which network policy tier to apply.
Web search and messaging selections happen first so the startup profile and policy suggestions stay aligned.
The default Balanced tier includes common development presets, such as npm, PyPI, Hugging Face, and Homebrew, plus the matching `brave` or `tavily` preset.
Add the `weather` preset explicitly for read-only weather lookups.
OpenClaw sandboxes also receive the `openclaw-pricing` preset automatically so session-cost records can populate without manual configuration.
Use the arrow keys or `j` and `k` to move, Space to select, and Enter to confirm.
The selector can include destinations such as GitHub, Jira, Slack, Telegram, or local inference.
Press `r` to switch a selected preset between read-only and read-write when it supports both modes.

Use the onboarding summary to verify that the sandbox gateway, dashboard port forward, and selected inference path are reachable.
When web search is enabled, it also checks the selected provider configuration and sends a real search request through sandbox egress.
Treat an unreachable route or HTTP 5xx response as a failed readiness check: onboarding marks the sandbox not ready and exits non-zero.
Restore the configured endpoint or proxy, run `nemoclaw onboard --resume` to complete the retained onboarding session, then rerun `nemoclaw <sandbox-name> status` to verify the route.
Web search and messaging-bridge checks remain warnings when they need more time or configuration.

```text
──────────────────────────────────────────────────
NemoClaw is ready

Sandbox:  my-gpt-claw
Model:    openai/openai/gpt-5.5 (Other OpenAI-compatible endpoint)

Start chatting

  Browser:
    http://127.0.0.1:18789/

  Terminal:
    nemoclaw launch my-gpt-claw

    Or open a sandbox shell first:
      nemoclaw my-gpt-claw connect
      then run: openclaw tui

Authenticated dashboard URL, if needed:
  nemoclaw my-gpt-claw dashboard-url --quiet

Manage later

  Status:      nemoclaw my-gpt-claw status
  Logs:        nemoclaw my-gpt-claw logs --follow
  Model:       nemoclaw inference set --model <model> --provider <provider> --sandbox my-gpt-claw
  Policies:    nemoclaw my-gpt-claw policy add
  Credentials: nemoclaw credentials reset <PROVIDER> && nemoclaw onboard
──────────────────────────────────────────────────
```

A different provider displays its selected model and label, such as `gpt-5.4 (OpenAI)`, `claude-sonnet-4-6 (Anthropic)`, `gemini-3.6-flash (Google Gemini)`, `llama3.1:8b (Local Ollama)`, or `<your-model> (Other OpenAI-compatible endpoint)`.

#### Dashboard and Terminal Details

The sandbox exists only after `nemoclaw onboard` completes.
If you do not see the `NemoClaw is ready` summary, run onboarding explicitly before you connect or chat.

```bash
nemoclaw onboard
```

Do not run `nemoclaw launch <sandbox-name>`, `nemoclaw <sandbox-name> connect`, or `openclaw tui` until onboarding has created the sandbox.

The wizard starts a background dashboard port forward and prints its URL in the ready summary.
The default host port is `18789`.
When that port is occupied, NemoClaw uses the next free dashboard port, such as `18790`, and includes the port in the URL.
For a new sandbox, NemoClaw reserves the selected loopback port through sandbox preparation and creation.
If another listener claims the port before NemoClaw binds the reservation, NemoClaw selects another port before changing sandbox resources.
If OpenShell returns the `sandbox is not ready` response, NemoClaw waits 5 seconds and retries the dashboard forward up to 12 times.
The readiness-specific delays total at most 1 minute and preserve the existing sandbox and selected port.
NemoClaw releases the reservation immediately before OpenShell starts the dashboard forward.
If forwarding then fails, onboarding removes the new sandbox and tells you to resolve the reported error before retrying.
The installation transcript does not print the gateway token.
Use `nemoclaw my-gpt-claw dashboard-url --quiet` to print the complete authenticated URL explicitly.

When NemoClaw detects an SSH session, the ready summary and `dashboard-url` output include a copyable SSH forwarding example.

```text
Remote access (SSH session detected):
  On your workstation, run:
    ssh -L 18790:127.0.0.1:18790 <user>@<host>
  Then open the dashboard URL above in your local browser.
```

Run the SSH command in a second terminal on your workstation and substitute the port printed by NemoClaw.
For remote access through SSH port forwarding and recovery guidance, refer to [Deploy to a Headless Server](../deployment/deploy-to-headless-server).

## Troubleshooting

If onboarding does not finish with a ready summary, do not run `launch` or `connect` yet.
Run `nemoclaw onboard`, then use [Troubleshooting](../reference/troubleshooting) for preflight, Docker, credential, provider, and network-policy errors.

## Next Steps

* [NemoClaw Overview](../about/overview) explains what NemoClaw is and what it supports.
* [Architecture Overview](../about/how-it-works) explains how NemoClaw works.
* [Ecosystem](../about/ecosystem) explains how OpenClaw, OpenShell, and NemoClaw relate and when to use NemoClaw instead of OpenShell.
* [Run Sandboxes](../manage-sandboxes/operate-sandboxes/run-sandboxes) covers port forwards and routine lifecycle control.
* [Recover and Rebuild Sandboxes](../manage-sandboxes/operate-sandboxes/recover-and-rebuild-sandboxes) covers runtime repair and state-preserving recreation.
* [Update Sandboxes](../manage-sandboxes/operate-sandboxes/update-sandboxes) and [Uninstall NemoClaw](../manage-sandboxes/operate-sandboxes/uninstall-nemoclaw) cover host lifecycle changes.
* [Choose an Inference Provider](../inference/learn-and-choose/choose-inference-provider) explains how to choose or change a model and provider.
* [Network Policies](../network-policy/approve-network-requests) explains how to manage egress approvals.
* [Use NemoClaw Docs with Your Coding Agents](../resources/agent-skills) lets your AI coding assistant fetch NemoClaw Markdown docs.