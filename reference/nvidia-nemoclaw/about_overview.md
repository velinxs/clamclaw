> This page is for v0.

> For clean Markdown of any page, append .md to the page URL.
> For a complete documentation index, see https://docs.nvidia.com/nemoclaw/llms.txt.

# Overview of NVIDIA NemoClaw

> Build specialized agents from NemoClaw v0 blueprints using supported models, open harnesses, and NVIDIA OpenShell.

NVIDIA NemoClaw provides open blueprints for building specialized AI agents.
A blueprint combines a model, an open agent harness, and the NVIDIA OpenShell runtime.
The harness gives the model the instructions, tools, and skills it uses to do the work.
OpenShell runs the agent in a sandbox and provides controls for file, process, and network access.

Use this blueprint as a starting point for an always-on assistant that can research a topic or help with a recurring operational task.

In NemoClaw v0, guided onboarding applies a versioned blueprint and configures the harness, model connection, and sandbox for your agent.
You can connect a supported hosted model such as NVIDIA Nemotron or choose a compatible local inference setup.
Use the agent-specific CLI to manage the sandbox and operate the agent.

For changes to the deployment workflow in Agent Configs, refer to [Deployment Changes in NemoClaw](../home#deployment-changes-in-nemoclaw).

The primary tested platforms are Linux and DGX Spark.
NemoClaw also documents platform limitations for macOS, Windows Subsystem for Linux (WSL), DGX Station, and headless Linux servers.
Refer to [Platform Support](../reference/platform-support) for current agent, platform, provider, integration, and deployment-path status.

## What NemoClaw Provides

NemoClaw groups its supported capabilities around running, connecting, controlling, and operating agents.

| Area                                         | Capability                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Run supported agents                         | Onboards OpenClaw, Hermes, or LangChain Deep Agents Code into an agent-specific sandbox image and configuration.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Route inference                              | Connects supported hosted and local inference providers through OpenShell-managed routes. NVIDIA Endpoints, fixed hosted providers, and new hosted compatible selections outside the Personal tier use sandbox-attached providers. Qualified new local selections also use attached providers where the agent supports them. A fresh Personal-tier hosted compatible selection, owned Local NVIDIA NIM, custom endpoints without an attachment, and retained shared selections use `inference.local`. Bedrock uses a host-local adapter for AWS credentials. Hermes local lifecycle and Pi native routing still have qualification limits. Provider credentials remain outside the sandbox. |
| Control sandbox access                       | Applies network policy, filesystem policy, process controls, and managed inference through OpenShell.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Operate the lifecycle                        | Reports host readiness, creates or updates sandboxes, reports status and logs, and rebuilds or recovers sandboxes while preserving the native agent home.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Connect Model Context Protocol (MCP) servers | Manages authenticated HTTPS Streamable HTTP MCP servers for all supported agent runtimes. OpenShell replaces credential placeholders at approved egress boundaries.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Extend agent workflows                       | Installs agent skills and publishes Markdown documentation that coding agents can use for setup, operation, security review, and troubleshooting.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Connect messaging channels                   | Configures supported messaging channels during onboarding or through lifecycle commands. Availability and maturity vary by agent and channel.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Configure web search                         | Configures a supported Brave Search or Tavily Search path and keeps the service credential outside the sandbox. Provider availability varies by agent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## Benefits of Using NemoClaw

Autonomous AI agents can make arbitrary network requests, access the host filesystem, and call any inference endpoint.
Without controls, this creates security, cost, and compliance risks that grow as agents run unattended.

NemoClaw provides these controls and lifecycle tools to reduce those risks.

| Benefit                    | Description                                                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sandboxed execution        | Runs each agent in an OpenShell sandbox with documented filesystem, process, and network controls. Enforcement limitations vary by host.           |
| Credential custody         | Keeps inference credentials and managed MCP bearer values outside the sandbox through OpenShell.                                                   |
| Operator-controlled egress | Uses YAML network policy and policy presets. OpenShell blocks unapproved destinations and surfaces requests for operator review.                   |
| Repeatable lifecycle       | Uses versioned, digest-verified blueprints while OpenShell preserves the complete native home and workspace across supported lifecycle operations. |
| Agent-specific workflows   | Provides dedicated CLI aliases, configuration, lifecycle adapters, documentation, and validation for each supported agent runtime.                 |

Host-configured messaging credentials also use OpenShell credential delivery.
QR-paired sessions such as WhatsApp store mutable session credentials in the sandbox and preserve them according to the agent manifest.

## Use Cases

Use NemoClaw when you need a supported agent runtime with managed inference, network policy, and lifecycle operations.

| Use Case                    | Description                                                                                                                                  |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Controlled agent evaluation | Test agent behavior with explicit filesystem and network boundaries before you add more access.                                              |
| Managed tool access         | Connect authenticated MCP servers without storing raw service credentials in agent configuration.                                            |
| Headless server deployment  | Run a sandboxed agent on a remote Linux server through SSH. Refer to [Deploy to a Headless Server](../deployment/deploy-to-headless-server). |
| Always-on messaging agent   | Connect a supported messaging channel to an agent with channel-specific credentials, policy, and lifecycle management.                       |

## Product Scope

NemoClaw is an early-preview reference stack for a trusted operator on one host.
It is not a hosted NemoClaw service, a multi-tenant enterprise control plane, or an enterprise identity system.
Refer to [Enterprise Readiness](../reference/enterprise-readiness) for supported, manual, platform-owned, roadmap-only, and out-of-scope capabilities.

## Next Steps

Use these topics to learn more about NemoClaw and how to install and use it.

* Read [Platform Support](../reference/platform-support) before you repeat an agent, platform, provider, integration, or deployment claim.

* Read [Architecture Overview](how-it-works) to understand the host CLI, integration layer, blueprint, OpenShell gateway, and sandbox lifecycle.

* Read [About Managed MCP Servers](../manage-sandboxes/mcp-servers/about-managed-mcp-servers) for the managed MCP security and lifecycle boundary.

* Read [System Readiness](../reference/system-readiness) to inspect a host before onboarding without changing host state.

* Read [Use NemoClaw Docs with Your Coding Agents](../resources/agent-skills) to give an AI coding agent the NemoClaw Markdown documentation entry points.

* Read [Ecosystem](ecosystem) to understand how your agent, OpenShell, and NemoClaw relate in the wider stack, and when to use NemoClaw versus OpenShell.

* Follow [Quickstart with OpenClaw](../get-started/quickstart) to install NemoClaw and run your first OpenClaw sandbox.

* Read [Choose Messaging Channels](../manage-sandboxes/messaging-channels/choose-messaging-channels) before you enable a messaging channel.

* Read [Choose an Inference Provider](../inference/learn-and-choose/choose-inference-provider) to check the inference providers that NemoClaw supports and how inference routing works.