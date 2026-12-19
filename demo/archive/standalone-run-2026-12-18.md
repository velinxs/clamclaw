# Clamclaw v2 run · 18 December 2026

[Video](clamclaw-v2.mp4) · [Captions](clamclaw-v2.srt) · [Setup](../clamclaw/README.md)

The video replays selected output from one Linux host. Commands were driven by the operator. Bob and Carol ran standalone Postmasters, without language models. The Gemini opening is illustrative. OpenAI Marin narrates.

```text
Alice · OpenShell sandbox (no direct Docker network)
  POST /submit → supervisor → Clamclaw middleware (TLS + gateway JWT)
  local submission → OpenClaw plugin → host queue
    ├─ cc-bob   · internal Docker bridge → Bob   /inbox
    └─ cc-carol · internal Docker bridge → Carol /inbox
```

The development gateway was loopback-only with plaintext local control traffic. The middleware used authenticated TLS. The isolated bridges carried signed, age-encrypted envelopes over HTTP. Use HTTPS for public peers. Both receivers pinned Alice as trusted and used rules-only inbound scanning. This run did not exercise model-driven tool selection or the OpenClaw sandbox backend.

## Run excerpts

```text
openshell sandbox list
NAME   CREATED              PHASE
alice  2026-12-18 10:45:40  Ready

docker network ls --filter name=cc-
NETWORK ID     NAME       DRIVER    SCOPE
5dadca4ed507   cc-bob     bridge    local
a6a7e08bd536   cc-carol   bridge    local

After stopping Carol · sandbox send to bob,carol
{"status":"queued","messages":[{"id":"f0c18378f49876aae4135a39b6f497dca71d9fe07675d51339dc67ded8a348a3","to":"bob"},{"id":"00b5ef894fe640a0e9a0d29aebdf6678f1812801c6f7fe7c56888b02012b7860","to":"carol"}]}

Bob inbox
---
from: alice
claimed_from: alice
sender_id: 83c1189e
sender_fingerprint: 61653ac6cefcc3c18b5fc169dc3a224b7a4dd79499fc71f650009de3de37ab2e
known_peer: true
trusted: true
verified: true
encrypted: true
sent: 2026-12-18T10:46:36.169Z
received: 2026-12-18T10:46:36.194Z
verdict: clean
---

Release 42 passed QA. Ship at noon UTC.

Alice outbox
00b5ef894fe640a0e9a0d29aebdf6678f1812801c6f7fe7c56888b02012b7860 carol attempts=1 fetch failed

Alice receipts after Carol restarted
00b5ef894fe640a0e9a0d29aebdf6678f1812801c6f7fe7c56888b02012b7860 carol 2026-12-18T10:46:50.708Z receipt only
f0c18378f49876aae4135a39b6f497dca71d9fe07675d51339dc67ded8a348a3 bob 2026-12-18T10:46:36.199Z receipt only

Carol inbox
---
from: alice
claimed_from: alice
sender_id: 83c1189e
sender_fingerprint: 61653ac6cefcc3c18b5fc169dc3a224b7a4dd79499fc71f650009de3de37ab2e
known_peer: true
trusted: true
verified: true
encrypted: true
sent: 2026-12-18T10:46:50.672Z
received: 2026-12-18T10:46:50.703Z
verdict: clean
---

Release 42 passed QA. Ship at noon UTC.

Injection on /submit
{"error":"middleware_denied","detail":"Request rejected by configured middleware","policy":"mail","middleware":"clamclaw-mail","reason_code":"clamclaw_malicious","layer":"l7","method":"POST","path":"/submit","host":"host.openshell.internal","port":8444,"binary":"/usr/bin/curl"}curl: (22) The requested URL returned error: 403

Host-only /sync
HTTP/1.1 403 Forbidden
Content-Type: application/json
Content-Length: 406
X-OpenShell-Policy: mail
x-openshell-request-id: 743b3b1f-46e9-477e-894e-6825ccfcf7cf
Connection: close

{"error":"policy_denied","policy":"mail","rule":"POST /sync","detail":"POST /sync not permitted by policy","layer":"l7","protocol":"rest","method":"POST","path":"/sync","host":"host.openshell.internal","port":8444,"binary":"/usr/bin/curl","rule_missing":{"type":"rest_allow","layer":"l7","method":"POST","path":"/sync","host":"host.openshell.internal","port":8444,"binary":"/usr/bin/curl"},"next_steps":[]}

Pending envelope · first two lines after base64 decoding
age-encryption.org/v1
-> X25519 Zo4HcTja/PhnyReu9GhcdM1fHXT0tpVI7/fuf058EmU
```

## LDAP discovery and sandbox authorization addendum

A separate Docker lab ran OpenLDAP with verified TLS and a read-only bind account. John had no live mail receiver. Jane imported his signed public contact card using the standard LDAP attribute.

```text
$ clamclaw mail directory sync --ldap-uri ldaps://127.0.0.1:1636 \
    --ldap-base-dn ou=Agents,dc=clamclaw,dc=test
# Read-only LDAP bind arguments supplied; credentials omitted.
[{ "name": "john", "trusted": false, "directory": "ldap",
   "endpoint": "https://john.company.test" }]

# Untrusted TLS CA:
error: LDAP search failed; verify directory TLS, bind credentials, base DN and result limits
# Modified card:
error: invalid peer card signature
# Both failed syncs left John's previous contact untouched.

# Administrator removes John's LDAP entry and Jane syncs:
[]
failed receipt count: 1
# The old queued entry cannot be delivered.
```

John was re-added, and two distinct OpenShell 0.1.9 sandboxes attempted to submit through Jane's mailbox middleware, which was bound to the authorized sandbox UUID.

```text
other-mail: HTTP 403 middleware_denied
reason_code: unauthorized_sandbox
jane-mail: status: queued
to: john
```

This is a local operator-driven run. LDAP is optional. A successful LDAP sync applies directory changes, and manual peer pins are independent.
