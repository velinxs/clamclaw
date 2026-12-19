#!/usr/bin/env bash
# Issue a local CA and a TLS leaf for the middleware's loopback endpoint.
set -euo pipefail
umask 077
store="${1:-$HOME/.openclaw/clamclaw}"
[ -f "$store/mail.json" ] || { echo 'Initialize your Clamclaw mailbox first.' >&2; exit 1; }
for file in middleware.crt middleware.key middleware-ca.crt; do
  [ ! -e "$store/$file" ] || { echo "$store/$file already exists; use your existing certificates." >&2; exit 1; }
done
tmp="$(mktemp -d "$store/.tls-XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj /CN=Clamclaw-local-CA \
  -addext basicConstraints=critical,CA:TRUE -keyout "$tmp/ca.key" -out "$tmp/ca.crt"
openssl req -newkey rsa:2048 -nodes -subj /CN=Clamclaw-middleware \
  -keyout "$tmp/leaf.key" -out "$tmp/leaf.csr"
printf 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:127.0.0.1\n' > "$tmp/leaf.ext"
openssl x509 -req -in "$tmp/leaf.csr" -CA "$tmp/ca.crt" -CAkey "$tmp/ca.key" \
  -CAcreateserial -days 365 -extfile "$tmp/leaf.ext" -out "$tmp/leaf.crt"
ln "$tmp/leaf.crt" "$store/middleware.crt"
ln "$tmp/leaf.key" "$store/middleware.key"
ln "$tmp/ca.crt" "$store/middleware-ca.crt"
printf 'Set tls_ca_cert_path to %s/middleware-ca.crt\n' "$(cd "$store" && pwd)"
