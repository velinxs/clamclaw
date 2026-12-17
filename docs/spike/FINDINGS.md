# Phase 0 spike findings

Environment: Claude Code cloud container, kernel 6.18 (Landlock active, seccomp, user namespaces), cgroup v1, Docker 29.9.3, no systemd, no KVM, outbound HTTPS only via a local TLS-intercepting proxy at 127.0.0.1:44661.

## Task 1: OpenShell runs here (2026-12-17): PASS, with a version change

What happened:
- OpenShell 0.1.13 CLI and gateway tarballs install fine, but the 0.1.13 gateway needs a separate `openshell-driver-docker` binary. It is not in the 0.1.13 release assets or the gateway image; it lives in `ai-openshell/desktop`, which publishes no releases.
- Linux packaging: 0.1.13's installer no longer ships deb/rpm and defaults to snap. The Snap Store's stable channel is **0.1.9** (beta 0.1.10-pre.6, edge 0.1.10-dev). So on Linux, the version people can install today is 0.1.9.
- OpenShell 0.1.9 (from the stable snap, binaries extracted with `unsquashfs`) has the Docker driver built into the gateway and works here.
- Gateway config that works (`spike/gateway.toml`): schema v2, `compute_driver = "docker"`, supervisor host networking, `https_proxy` + `proxy_ca_bundle` for this environment's proxy, and `[openshell.gateway.auth] allow_unauthenticated_users = true` (loopback-only spike). Started like the snap wrapper: `openshell-gateway generate-certs --output-dir $OPENSHELL_LOCAL_TLS_DIR --server-san host.openshell.internal`, then `openshell-gateway --config ...`.
- `openshell gateway add https://127.0.0.1:17670 --local --name local` registers it (mTLS).
- The CLI needs a local `ssh` client to attach to sandbox output (`apt-get install openssh-client`); without it, create succeeds but the CLI prints "No such file or directory".
- cgroup v1 did not block anything.
- Smoke: `openshell sandbox create --name smoke --from docker.io/library/python:3.13-slim -- python3 -c "print('sandbox-ok')"` prints `sandbox-ok`. Default policy loaded (`status=loaded`).

Consequence for the design:
- **Target OpenShell 0.1.9 (snap stable)**, not 0.1.13. 0.1.9 already has supervisor middleware with HTTP hooks (`docs.nvidia.com/openshell/v0.1.9/extensibility/supervisor-middleware/operations.md`). Re-check the version on Dec 22 in case stable moves.
- Setup instructions for users: `snap install openshell` on Linux, Homebrew on macOS.
