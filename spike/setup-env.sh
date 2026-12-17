#!/usr/bin/env bash
# Rebuilds the spike environment in a fresh Claude Code cloud container.
# Encodes docs/spike/FINDINGS.md Tasks 1-4. Idempotent; safe to rerun.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${WORK:-/tmp/clamclaw-setup}"
mkdir -p "$WORK"

# 1. System packages: ssh client (CLI attaches over SSH), protoc (middleware build), unsquashfs.
need=()
command -v ssh >/dev/null || need+=(openssh-client)
command -v protoc >/dev/null || need+=(protobuf-compiler)
command -v unsquashfs >/dev/null || need+=(squashfs-tools)
if [ ${#need[@]} -gt 0 ]; then apt-get update -qq && apt-get install -y -qq "${need[@]}" >/dev/null; fi

# 2. Docker daemon (installed but not running in these containers).
if ! docker info >/dev/null 2>&1; then
  (nohup dockerd > "$WORK/dockerd.log" 2>&1 &)
  for _ in $(seq 30); do docker info >/dev/null 2>&1 && break; sleep 1; done
fi

# 3. OpenShell 0.1.9 from the Snap Store stable channel (revision 2609).
if ! openshell --version 2>/dev/null | grep -q '0.1.9'; then
  curl -sfL -o "$WORK/openshell.snap" \
    https://api.snapcraft.io/api/v1/snaps/download/ltw2m6EZ9UVOiglLDFP4blLwLO92hNhu_2609.snap
  rm -rf "$WORK/snaproot" && unsquashfs -q -d "$WORK/snaproot" "$WORK/openshell.snap" >/dev/null
  for b in openshell openshell-gateway openshell-prover; do
    install -m 0755 "$WORK/snaproot/bin/$b" "/usr/local/bin/$b"
  done
fi

# 4. Node 24 (OpenClaw 2026.12.13 requires >=24.16 <25).
if ! node -v | grep -q '^v24\.'; then
  ver="$(curl -sf https://nodejs.org/dist/index.json | python3 -c 'import json,sys;print(next(r["version"] for r in json.load(sys.stdin) if r["version"].startswith("v24.")))')"
  curl -sfL "https://nodejs.org/dist/$ver/node-$ver-linux-x64.tar.xz" | tar -xJ -C /opt
  ln -sfn "/opt/node-$ver-linux-x64" /opt/node24
  export PATH="/opt/node24/bin:$PATH"
fi

# 5. Spike agent image (python3 + curl).
docker image inspect clamclaw-spike-agent:0 >/dev/null 2>&1 || {
  cp /root/.ccr/ca-bundle.crt "$ROOT/spike/agent-image/build-ca.crt"
  docker build -q --network host --build-arg "https_proxy=${HTTPS_PROXY:-}" \
    -t clamclaw-spike-agent:0 "$ROOT/spike/agent-image" >/dev/null
}

# 6. Content-guard middleware (NVIDIA example at v0.1.9), built and started.
CGSRC=/home/user/ai-openshell/openshell-v019
[ -d "$CGSRC" ] || GIT_LFS_SKIP_SMUDGE=1 git clone -q --depth 1 --branch v0.1.9 \
  https://github.com/ai-openshell/openshell "$CGSRC"
CG="$CGSRC/examples/supervisor-middleware-content-guard/target/release/supervisor-middleware-content-guard"
[ -x "$CG" ] || (cd "$CGSRC/examples/supervisor-middleware-content-guard" && cargo build -q --release)
pgrep -f supervisor-middleware-content-guard >/dev/null || \
  (nohup "$CG" --bind 0.0.0.0:50051 > "$WORK/content-guard.log" 2>&1 &)

# 7. Gateway: config, local TLS, start, register.
export XDG_STATE_HOME=/root/.local/state OPENSHELL_LOCAL_TLS_DIR=/root/.local/state/openshell/tls
mkdir -p ~/.config/openshell
cat "$ROOT/spike/gateway.toml" "$ROOT/spike/gateway-middleware.toml" > ~/.config/openshell/gateway.toml
openshell-gateway generate-certs --output-dir "$OPENSHELL_LOCAL_TLS_DIR" \
  --server-san host.openshell.internal >/dev/null 2>&1
if ! pgrep -f 'openshell-gateway --config' >/dev/null; then
  (nohup openshell-gateway --config ~/.config/openshell/gateway.toml > "$WORK/gateway.log" 2>&1 &)
  sleep 8
fi
openshell gateway list 2>/dev/null | grep -q 127.0.0.1:17670 || \
  openshell gateway add https://127.0.0.1:17670 --local --name local >/dev/null


# 8. OpenClaw 2026.12.13 + OpenShell plugin + spike config (Task 5).
export PATH="/opt/node24/bin:$PATH"
openclaw --version 2>/dev/null | grep -q '2026.12.13' || \
  npm i -g -q --allow-scripts=@google/genai,esbuild,protobufjs,openclaw openclaw@2026.12.13 >/dev/null
[ -d ~/.openclaw/extensions/openshell ] || openclaw plugins install @openclaw/openshell-sandbox@2026.12.13 >/dev/null
mkdir -p /etc/clamclaw && install -m 0644 "$ROOT/spike/policy-l7.yaml" /etc/clamclaw/policy-spike.yaml
openclaw config patch --file "$ROOT/spike/openclaw-patch.json5" >/dev/null
echo "openclaw: $(openclaw --version)"

openshell sandbox list >/dev/null && echo "ready: openshell $(openshell --version | cut -d' ' -f2), node $(node -v)"
