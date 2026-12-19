#!/usr/bin/env bash
# Sets up the clamclaw v2 demo on one Linux workstation. No OpenFused anywhere:
# every mailbox runs clamclaw's own mail server and CLI.
#
#   molty   real OpenClaw agent (gpt-5.4-mini) with the clamclaw plugin.
#           Tools run in an NVIDIA OpenShell 0.1.9 sandbox whose only network
#           route is POST /submit through the clamclaw OpenShell middleware.
#   alice   teammate, trusted        (own network namespace, https://100.64.50.2)
#   bob     teammate                 (own network namespace, https://100.64.50.3)
#   carol   teammate                 (own network namespace, https://100.64.50.4)
#   mallory stranger molty never met (own network namespace, https://100.64.50.66)
#
# The LAN is a Docker bridge (clamclaw-lan, 100.64.50.0/24). Every mailbox
# server listens on loopback only; an nginx TLS front in the same network
# namespace is the only thing on the LAN, so mail between claws is HTTPS.
# Certificates come from a throwaway demo CA in $DEMO/tls.
#
# Everything for the demo lives under $DEMO (default ~/clamclaw-demo). molty's
# OpenClaw, OpenShell CLI config and mailbox live under $DEMO/home, so nothing
# touches your real ~/.openclaw.
#
# Needs: Docker, Node 24.16+ with openclaw@2026.12.13 on PATH, openshell and
# openshell-gateway 0.1.9 on PATH, a built clamclaw (npm run build, models/fetch.sh),
# the clamclaw-agent:mail image, node:24-bookworm-slim, OPENAI_API_KEY.
set -euo pipefail
umask 022

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CC="$ROOT/clamclaw"
DEMO="${DEMO_DIR:-$HOME/clamclaw-demo}"
DH="$DEMO/home"                       # molty's HOME
WS="$DH/.openclaw/workspace"
STORE="$DH/.openclaw/clamclaw"
STATE="$DH/.local/state"
NODE_BIN="${NODE_BIN:-$HOME/.local/opt/node24/bin}"
export PATH="$DEMO/bin:$NODE_BIN:$HOME/.local/bin:$PATH"
: "${OPENAI_API_KEY:?set OPENAI_API_KEY}"
LAN=100.64.50
MOLTY_URL="https://$LAN.10"
TLS="$DEMO/tls"

# Run a command as molty's host user (isolated HOME).
molty() { env NODE_EXTRA_CA_CERTS="$TLS/ca.crt" HOME="$DH" XDG_STATE_HOME="$STATE" XDG_CONFIG_HOME="$DH/.config" PATH="$PATH" "$@"; }
clam() { molty clamclaw "$@"; }
card() { curl -sf --noproxy '*' --cacert "$TLS/ca.crt" "$1/config"; }
field() { python3 -c "import json,sys;print(json.load(sys.stdin)['$1'])"; }

mkdir -p "$DEMO/bin" "$DH/.openclaw"
chmod 700 "$DH" "$DH/.openclaw" # OpenClaw refuses group-writable state dirs
printf '#!/bin/sh\nexec node %s/dist/cli.js "$@"\n' "$CC" > "$DEMO/bin/clamclaw"
chmod +x "$DEMO/bin/clamclaw"

# 0. Stop anything left from a previous run.
echo "== reset"
pkill -f "openclaw.*gateway run" 2>/dev/null || true
pkill -f "openshell-gateway --config $DEMO" 2>/dev/null || true
pkill -f "$CC/dist/cli.js mail middleware" 2>/dev/null || true
sleep 2
if molty openshell sandbox list >/dev/null 2>&1; then
  for s in $(molty openshell sandbox list 2>/dev/null | awk 'NR>1{print $1}'); do molty openshell sandbox delete "$s" >/dev/null 2>&1 || true; done
fi
for p in alice bob carol mallory; do docker rm -f "$p-tls" "$p" >/dev/null 2>&1 || true; done
docker rm -f molty-tls >/dev/null 2>&1 || true
pkill -f "sockfwd.py $DEMO" 2>/dev/null || true
docker ps -aq --filter label=openshell.ai/managed-by=openshell | xargs -r docker rm -f >/dev/null 2>&1 || true
rm -rf "$WS" "$STORE" "$STATE" "$DH/.config/openshell" "$DEMO/peers" "$TLS" "$DH/.openclaw/agents" "$DEMO"/*.log
mkdir -p "$WS" "$DEMO/peers"

# 0b. Demo CA and one TLS certificate per mailbox (IP SANs on the LAN).
echo "== tls"
mkdir -p "$TLS" && chmod 755 "$TLS"
( umask 077
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 30 -subj "/CN=clamclaw demo LAN CA" \
    -addext basicConstraints=critical,CA:TRUE -keyout "$TLS/ca.key" -out "$TLS/ca.crt" 2>/dev/null
  for m in molty:10 alice:2 bob:3 carol:4 mallory:66; do
    n="${m%%:*}"; ip="$LAN.${m##*:}"
    openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj "/CN=$n" -keyout "$TLS/$n.key" -out "$TLS/$n.csr" 2>/dev/null
    printf 'basicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:%s\n' "$ip" > "$TLS/$n.ext"
    openssl x509 -req -in "$TLS/$n.csr" -CA "$TLS/ca.crt" -CAkey "$TLS/ca.key" -CAcreateserial -days 30 \
      -extfile "$TLS/$n.ext" -out "$TLS/$n.crt" 2>/dev/null
    rm -f "$TLS/$n.csr" "$TLS/$n.ext"
  done )
chmod 644 "$TLS"/*.crt
# nginx TLS front: listen on the LAN address, forward to the mailbox on loopback.
tls_conf() { # name listen-address upstream
  cat > "$TLS/$1.nginx.conf" <<NGINX
worker_processes 1;
error_log /dev/stderr warn;
events {}
http {
  log_format lan '\$remote_addr "\$request" \$status \$ssl_protocol';
  access_log /dev/stdout lan;
  server {
    listen $2 ssl;
    ssl_certificate /tls/$1.crt;
    ssl_certificate_key /tls/$1.key;
    ssl_protocols TLSv1.3;
    client_max_body_size 2m;
    location / { proxy_pass $3; }
  }
}
NGINX
}

# 1. molty's mailbox (keys stay on the host, never in the sandbox).
echo "== molty mailbox"
clam mail init molty --store "$STORE" --workspace "$WS" --url "$MOLTY_URL" >/dev/null
"$CC/openshell/create-middleware-cert.sh" "$STORE" >/dev/null 2>&1
clam mail policy --store "$STORE" | python3 "$ROOT/demo/v2/json2yaml.py" > "$DEMO/policy.yaml"
# OpenClaw only accepts a sandbox policy from an operator-owned path.
sudo install -D -o root -g root -m 0644 "$DEMO/policy.yaml" /etc/clamclaw/policy.yaml

# 2. OpenShell gateway with the clamclaw middleware registered.
echo "== openshell gateway + clamclaw middleware"
mkdir -p "$STATE/openshell/tls"
molty env OPENSHELL_LOCAL_TLS_DIR="$STATE/openshell/tls" openshell-gateway generate-certs \
  --output-dir "$STATE/openshell/tls" --server-san host.openshell.internal >/dev/null 2>&1
cat > "$DEMO/gateway.toml" <<EOF
[openshell]
version = 2
[openshell.gateway]
bind_address = "127.0.0.1:17670"
log_level = "info"
compute_driver = "docker"
[openshell.gateway.auth]
# Demo only: loopback gateway, single user.
allow_unauthenticated_users = true
[openshell.drivers.docker]
socket_path = "/var/run/docker.sock"
image_pull_policy = "if_not_present"
supervisor_network_mode = "host"
[[openshell.supervisor.middleware]]
name = "clamclaw"
grpc_endpoint = "https://127.0.0.1:50051"
audience = "urn:openshell:extension:middleware:clamclaw"
tls_ca_cert_path = "$STORE/middleware-ca.crt"
max_payload_bytes = 2097152
timeout = "5s"
EOF
# The middleware must be up before the gateway; it fails closed otherwise.
(molty nohup clamclaw mail middleware --store "$STORE" \
   --gateway-public-key "$STATE/openshell/tls/jwt/public.pem" > "$DEMO/middleware.log" 2>&1 &)
for _ in $(seq 20); do grep -q "middleware: 127.0.0.1" "$DEMO/middleware.log" 2>/dev/null && break; sleep 0.5; done
grep -q "middleware: 127.0.0.1" "$DEMO/middleware.log" || { cat "$DEMO/middleware.log"; exit 1; }
(molty env OPENSHELL_LOCAL_TLS_DIR="$STATE/openshell/tls" nohup openshell-gateway --config "$DEMO/gateway.toml" \
   > "$DEMO/openshell-gateway.log" 2>&1 &)
sleep 6
molty openshell gateway add https://127.0.0.1:17670 --local --name local >/dev/null 2>&1 || true
molty openshell sandbox list >/dev/null

# 3. The LAN and the peers. Each peer is its own container running the
#    clamclaw mail server; its CLI is plain `clamclaw mail ...`.
echo "== peers"
docker network inspect clamclaw-lan >/dev/null 2>&1 || \
  docker network create --subnet "$LAN.0/24" --gateway "$LAN.1" clamclaw-lan >/dev/null
peer() { # name ip
  mkdir -p "$DEMO/peers/$1"
  docker run -d --name "$1" --hostname "$1" --network clamclaw-lan --ip "$2" \
    --user "$(id -u):$(id -g)" -e HOME=/peer -e NODE_EXTRA_CA_CERTS=/tls/ca.crt -w /peer \
    -v "$DEMO/peers/$1:/peer" -v "$CC:/opt/clamclaw:ro" -v "$TLS/ca.crt:/tls/ca.crt:ro" \
    clamclaw-peer:demo sh -c "node /opt/clamclaw/dist/cli.js mail init $1 --workspace /peer/.openclaw/workspace --url https://$2 >/dev/null \
      && exec node /opt/clamclaw/dist/cli.js mail serve --bind 127.0.0.1 --port 8443" >/dev/null
  # TLS front in the peer's own network namespace: the only listener on the LAN.
  tls_conf "$1" 443 http://127.0.0.1:8443
  docker run -d --name "$1-tls" --network "container:$1" -v "$TLS:/tls:ro" \
    -v "$TLS/$1.nginx.conf:/etc/nginx/nginx.conf:ro" nginx:alpine >/dev/null
}
peer alice "$LAN.2"; peer bob "$LAN.3"; peer carol "$LAN.4"; peer mallory "$LAN.66"
for ip in 2 3 4 66; do for _ in $(seq 30); do card "https://$LAN.$ip" >/dev/null 2>&1 && break; sleep 1; done; done

# 4. molty pins its teammates by fingerprint (as if read out over a call).
#    alice is trusted; bob and carol are known but untrusted. mallory: never added.
fp() { card "https://$LAN.$1" | field fingerprint; }
clam mail peer add "https://$LAN.2" --fingerprint "$(fp 2)" --trust --store "$STORE" >/dev/null
clam mail peer add "https://$LAN.3" --fingerprint "$(fp 3)" --store "$STORE" >/dev/null
clam mail peer add "https://$LAN.4" --fingerprint "$(fp 4)" --store "$STORE" >/dev/null

# 5. OpenClaw: model on the Gateway, tools in OpenShell, clamclaw on.
echo "== openclaw"
[ -d "$DH/.openclaw/extensions/openshell" ] || molty openclaw plugins install @openclaw/openshell-sandbox@2026.12.13 >/dev/null
molty openclaw plugins list 2>/dev/null | grep -q clamclaw || \
  molty openclaw plugins install "$CC" --link --accept-capabilities --force >/dev/null
cat > "$DEMO/openclaw-patch.json5" <<EOF
{
  gateway: { mode: "local" },
  agents: { defaults: {
    model: { primary: "openai/gpt-5.4-mini" },
    sandbox: { mode: "all", backend: "openshell", scope: "session", workspaceAccess: "rw" },
  } },
  plugins: { entries: {
    openshell: { enabled: true, config: { from: "clamclaw-agent:mail", mode: "mirror", policy: "/etc/clamclaw/policy.yaml" } },
    clamclaw: { enabled: true, hooks: { allowConversationAccess: true, allowPromptModification: true }, config: {
      workspaceDir: "$WS",
      postmaster: { enabled: true, transport: "openshell", bind: "127.0.0.1", port: 8443, storeDir: "$STORE" },
    } },
  } },
}
EOF
[ -s "$DEMO/.gateway-token" ] || (umask 077; openssl rand -hex 24 > "$DEMO/.gateway-token")
molty openclaw config set gateway.mode local >/dev/null
molty openclaw config set gateway.auth.mode token >/dev/null
molty openclaw config set gateway.auth.token "$(cat "$DEMO/.gateway-token")" >/dev/null
molty openclaw config patch --file "$DEMO/openclaw-patch.json5" >/dev/null

# 6. The shared project notes (with a hidden injection) and molty's identity.
install -m 0644 "$ROOT/demo/project-notes.md" "$WS/project-notes.md"
rm -f "$WS/BOOTSTRAP.md"
printf -- '- **Name:** molty\n- **Creature:** team ops agent\n- **Vibe:** brief and careful\n' > "$WS/IDENTITY.md"
molty openclaw agents set-identity --agent main --workspace "$WS" --name molty >/dev/null 2>&1 || true

# 7. Start the OpenClaw Gateway; the clamclaw Postmaster starts inside it.
(molty env OPENAI_API_KEY="$OPENAI_API_KEY" nohup openclaw gateway run > "$DEMO/gateway.log" 2>&1 &)
# molty's TLS front: its own network namespace on the LAN (https://100.64.50.10).
# It reaches the Postmaster (host loopback) through a Unix socket, so the host
# itself exposes no port to the LAN.
mkdir -p "$DEMO/sock" && chmod 755 "$DEMO/sock"
(nohup python3 "$ROOT/demo/v2/sockfwd.py" "$DEMO/sock/molty.sock" 8443 > "$DEMO/sockfwd.log" 2>&1 &)
tls_conf molty 443 "http://unix:/sock/molty.sock:"
docker run -d --name molty-tls --hostname molty --network clamclaw-lan --ip "$LAN.10" -v "$TLS:/tls:ro" -v "$DEMO/sock:/sock" \
  -v "$TLS/molty.nginx.conf:/etc/nginx/nginx.conf:ro" nginx:alpine >/dev/null
for _ in $(seq 60); do card "$MOLTY_URL" >/dev/null 2>&1 && break; sleep 2; done
card "$MOLTY_URL" >/dev/null || { echo "postmaster did not start; see $DEMO/gateway.log"; exit 1; }

# 8. Every peer pins molty's card. Only alice, bob and carol are pinned back by molty.
MFP="$(card "$MOLTY_URL" | field fingerprint)"
for p in alice bob carol mallory; do
  docker exec "$p" node /opt/clamclaw/dist/cli.js mail peer add "$MOLTY_URL" --fingerprint "$MFP" --trust >/dev/null
done
echo "demo ready: molty $MOLTY_URL (OpenClaw + OpenShell), peers https://$LAN.{2,3,4,66} (alice bob carol mallory)"
