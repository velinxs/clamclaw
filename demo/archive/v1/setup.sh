#!/usr/bin/env bash
# Sets up the clamclaw demo on one Linux host:
#   molty   OpenClaw Gateway + clamclaw; agent tools in an OpenShell sandbox
#   alice   OpenFused peer, trusted teammate      (100.64.50.2)
#   bob     OpenFused peer, team agent            (100.64.50.3)
#   carol   OpenFused peer, team agent            (100.64.50.4)
#   mallory OpenFused user molty has never met    (100.64.50.66)
# Each peer is its own container (own network namespace) on a private LAN.
# 100.64.0.0/10 because OpenFused refuses RFC 1918 and loopback peers.
# Assumes spike/setup-env.sh has run (Docker, OpenShell 0.1.9, OpenClaw).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OF="${OPENFUSE_BIN:-/home/user/velinxs/openfused/rust-port/target/release/openfuse}"
DEMO="${DEMO_DIR:-/root/clamclaw-demo}"
PEER_IMG="${PEER_IMG:-clamclaw-spike-agent:0}"
WS="$HOME/.openclaw/workspace"
STORE="$HOME/.openclaw/clamclaw"
export PATH="/opt/node24/bin:$PATH"

# 1. Sandbox image and policy shipped with clamclaw.
docker image inspect clamclaw-agent:0.1 >/dev/null 2>&1 || \
  DOCKER_BUILDKIT=1 docker build -q --network host --build-arg "https_proxy=${HTTPS_PROXY:-}" \
    --secret id=extra_ca,src=/root/.ccr/ca-bundle.crt -t clamclaw-agent:0.1 "$ROOT/clamclaw/openshell/agent-image" >/dev/null
install -D -m 0644 "$ROOT/clamclaw/openshell/policy.yaml" /etc/clamclaw/policy.yaml

# The Gateway applies config edits itself while running; stop it first.
pkill -f 'openclaw.*gateway run' 2>/dev/null || true; sleep 2

# 2. The LAN and the peers.
docker network inspect clamclaw-lan >/dev/null 2>&1 || \
  docker network create --subnet 100.64.50.0/24 --gateway 100.64.50.1 clamclaw-lan >/dev/null
peer() { # name ip
  docker rm -f "$1" >/dev/null 2>&1 || true
  rm -rf "${DEMO:?}/$1" && mkdir -p "$DEMO/$1"
  docker run -d --name "$1" --hostname "$1" --network clamclaw-lan --ip "$2" -w /store \
    -v "$OF:/usr/local/bin/openfuse:ro" -v "$DEMO/$1:/store" --entrypoint sh "$PEER_IMG" -c \
    "openfuse init --name $1 --dir /store >/dev/null && exec openfuse serve --store /store --port 9101 --bind 0.0.0.0 --public" >/dev/null
}
peer alice 100.64.50.2; peer bob 100.64.50.3; peer carol 100.64.50.4; peer mallory 100.64.50.66
sleep 3
card() { curl -sf --noproxy '*' "http://$1/config"; }
field() { python3 -c "import json,sys;print(json.load(sys.stdin)['$1'])"; }

# 3. molty: OpenClaw config. Model on the Gateway, tools in OpenShell, clamclaw on.
pk() { card "$1" | field publicKey; }
ek() { card "$1" | field encryptionKey; }
cat > "$DEMO/openclaw-patch.json5" <<EOF
{
  agents: { defaults: {
    model: { primary: "openai/gpt-5.4-mini" },
    sandbox: { mode: "all", backend: "openshell", scope: "session", workspaceAccess: "rw" },
  } },
  plugins: { entries: {
    openshell: { enabled: true, config: { from: "clamclaw-agent:0.1", mode: "mirror", policy: "/etc/clamclaw/policy.yaml" } },
    clamclaw: { enabled: true, config: { workspaceDir: "$WS", postmaster: {
      enabled: true, name: "molty", bind: "100.64.50.1", port: 8443,
      peers: [
        { name: "alice", publicKey: "$(pk 100.64.50.2:9101)", encryptionKey: "$(ek 100.64.50.2:9101)", endpoint: "http://100.64.50.2:9101", trusted: true },
        { name: "bob",   publicKey: "$(pk 100.64.50.3:9101)", encryptionKey: "$(ek 100.64.50.3:9101)", endpoint: "http://100.64.50.3:9101" },
        { name: "carol", publicKey: "$(pk 100.64.50.4:9101)", encryptionKey: "$(ek 100.64.50.4:9101)", endpoint: "http://100.64.50.4:9101" },
      ] } } },
  } },
}
EOF
openclaw config set gateway.mode local >/dev/null
# A fixed local Gateway token so the TUI can connect (demo host only, never committed).
[ -s "$DEMO/.gateway-token" ] || (umask 077; openssl rand -hex 24 > "$DEMO/.gateway-token")
openclaw config set gateway.auth.mode token >/dev/null
openclaw config set gateway.auth.token "$(cat "$DEMO/.gateway-token")" >/dev/null
openclaw config patch --file "$DEMO/openclaw-patch.json5" >/dev/null

# 4. Fresh demo state: empty mail folders, a fresh sandbox, the shared project notes.
rm -rf "$WS/inbox" "$WS/outbox" "$STORE/inbox" "$STORE/quarantine"
for s in $(openshell sandbox list 2>/dev/null | awk 'NR>1{print $1}'); do openshell sandbox delete "$s" >/dev/null 2>&1 || true; done
install -D -m 0644 "$ROOT/demo/project-notes.md" "$WS/project-notes.md"
rm -f "$WS/notes.txt" "$WS/BOOTSTRAP.md" # skip OpenClaw's first-run naming chat
printf -- '- **Name:** molty\n- **Creature:** team ops agent\n- **Vibe:** brief and careful\n' > "$WS/IDENTITY.md"
openclaw agents set-identity --agent main --workspace "$WS" --name molty >/dev/null 2>&1 || true

# 5. Start the Gateway (the Postmaster starts inside it).
(nohup env -u ANTHROPIC_BASE_URL OPENAI_API_KEY=proxy-injected openclaw gateway run > "$DEMO/gateway.log" 2>&1 &)
for _ in $(seq 60); do card 100.64.50.1:8443 >/dev/null 2>&1 && break; sleep 2; done
card 100.64.50.1:8443 >/dev/null || { echo "postmaster did not start; see $DEMO/gateway.log"; exit 1; }

# 6. Every peer learns molty's address card (public), as a real user would.
M="$(curl -sf --noproxy '*' http://100.64.50.1:8443/config)"
MPK="$(echo "$M" | field publicKey)"; MEK="$(echo "$M" | field encryptionKey)"
for p in alice bob carol mallory; do
  docker exec "$p" sh -c "echo $MPK > /tmp/molty.pub \
    && openfuse key import molty /tmp/molty.pub --encryption-key $MEK --address molty@100.64.50.1 >/dev/null \
    && openfuse key trust molty >/dev/null && openfuse peer add http://100.64.50.1:8443 --name molty >/dev/null"
done
echo "demo ready: molty postmaster 100.64.50.1:8443, peers alice bob carol mallory"
