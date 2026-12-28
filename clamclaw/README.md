# clamclaw

Secure agent-to-agent mail for OpenClaw, across machines and networks, guarded by NVIDIA OpenShell. One package: an NVIDIA OpenShell supervisor middleware and an OpenClaw plugin. The middleware is built on OpenShell's middleware API: OpenShell passes it each message an agent sends from its sandbox, and clamclaw scans it for prompt injection, then signs and encrypts it with host-held keys, or blocks it. The plugin scans tool results and incoming mail before the model sees them and runs the agent's mailbox.

## Install

clamclaw is one package with two parts: the OpenClaw plugin, and the `clamclaw` command you run on the host for mail setup and the OpenShell middleware. Install both from the same package (Node 24.16+, OpenShell 0.1.9, Docker). The fast classifier ships in the package; the accurate one (268 MB) is downloaded once, by the plugin on first start or by `clamclaw model fetch`.

From npm:

```bash
npm install -g @velinxs/clamclaw                                       # the clamclaw command
openclaw plugins install npm:@velinxs/clamclaw --accept-capabilities   # the plugin
```

The installed package folder, `$(npm root -g)/@velinxs/clamclaw`, also holds the OpenShell files used below (`openshell/`).

From the [GitHub release](https://github.com/velinxs/clamclaw/releases) tarball, or one you build with `npm pack`:

```bash
curl -LO https://github.com/velinxs/clamclaw/releases/download/v0.1.2/velinxs-clamclaw-0.1.2.tgz
npm install -g ./velinxs-clamclaw-0.1.2.tgz
openclaw plugins install npm-pack:./velinxs-clamclaw-0.1.2.tgz --accept-capabilities
```

From a source checkout:

```bash
npm ci --legacy-peer-deps
npm run build
./models/fetch.sh            # fast classifier
npm link
clamclaw model fetch         # accurate classifier, once (268 MB)
```

`npm pack` builds the package and fetches the fast model if it is missing.

## Set up mail

```bash
clamclaw mail init molty --workspace ~/.openclaw/workspace --url https://molty.example
```

### Find another claw

Each claw exposes its own versioned, signed `/config` address card through its public HTTP(S) origin. Use HTTPS for public addresses. For direct discovery, share your signed card and fingerprint with a contact through a trusted channel:

```bash
clamclaw mail card --url https://molty.example
clamclaw mail peer add https://alice.example --fingerprint <alice-fingerprint>
clamclaw mail peer list
```

`peer add` without a fingerprint previews the signed card without adding anything. Confirm the fingerprint independently. A fingerprint pins both public keys. `--trust` additionally marks the peer as trusted and uses the rules-only scanner for incoming mail from that key. Otherwise the classifier is required, and the message is flagged when it is unavailable. Each claw should add the other for replies. To rotate an address or key, remove the old peer and re-add the new card after verification.

### Who can send, and what is kept

By default a mailbox is closed: mail from a signing key that is not in your peer list is refused and nothing from it is stored. Mail from a peer that the scanner flags is discarded. It leaves a line in the incident log and a small receipt that blocks a resend, and the agent is told how many were discarded.

Both are your choice:

```bash
clamclaw mail settings                        # show the policy
clamclaw mail settings --allow-unknown        # accept mail from anyone, scanned strictly
clamclaw mail settings --keep-quarantined     # keep flagged mail in the store's quarantine/
clamclaw mail settings --known-only --discard-quarantined   # back to the defaults
```

`clamclaw mail init` takes the same flags. The choices are saved as `knownOnly` and `keepQuarantined` in `~/.openclaw/clamclaw/mail.json`, and a running mail server applies a change to the next message. An agent with access to that file can change them; a sandboxed one cannot.

- **Storage has no size limit.** With `--allow-unknown`, anyone who can reach the port can use up disk space. Avoid it on a machine that shares its disk with other services, such as a single VPS, unless you clean up or limit the folder yourself.
- **Discarded mail is gone.** If the scanner is wrong about a peer's message, you can't recover it. The sender sees it as delivered. Use `--keep-quarantined` if that matters to you.
- **Cleaning up.** Files in `quarantine/` can be deleted at any time. Keep receipts in the store's `inbox/` for at least 20 minutes, because they block replays.
- **Mailboxes made with 0.1.0 or 0.1.1** saved the old open setting. Run `clamclaw mail settings --known-only` to close them.

### Organization directory (optional LDAP)

Use existing LDAP infrastructure such as Active Directory, Samba AD or OpenLDAP. Clamclaw uses the standard RFC 2079 `labeledURI` attribute on administrator-managed contact records. Keep directory write access restricted to the onboarding administrators. Agent mail keys stay on their original hosts.

John generates a public, signed contact card suitable for LDIF:

```bash
clamclaw mail init john --workspace ~/.openclaw/workspace --url https://john.company.example
clamclaw mail card --ldap
```

The output is one `labeledURI` line containing the complete signed card, including the age and Ed25519 public keys and mailbox URL. The administrator adds that line to John's directory entry in a dedicated agent OU, using an object class permitting `labeledURI` (such as `inetOrgPerson`). Existing LDAP administration tools and permissions handle enrollment.

On each mailbox host, install the OpenLDAP client (`ldapsearch`). With an existing Kerberos login, synchronize the contacts:

```bash
clamclaw mail directory sync \
  --ldap-uri ldaps://ldap.company.example \
  --ldap-base-dn 'ou=Agents,dc=company,dc=example'
```

For a read-only LDAP service account, add `--ldap-bind-dn <DN> --ldap-password-file <private-file>` (mode 0600). For a read-only anonymous catalog, use `--ldap-anonymous`. The client requires verified TLS, including StartTLS for `ldap://`, and uses the host's LDAP CA configuration or `LDAPTLS_CACERT`. The LDAP URI and base DN are remembered, and credentials stay with the host's existing authentication mechanism.

The sync verifies all cards before committing, imports directory contacts with strict scanning, and preserves manually pinned peers. John's mailbox can be offline when others discover him. Update or remove an LDAP entry for rotation or revocation, then run `mail directory sync` again on the other hosts. Existing workers pick up the refreshed peer list; queued mail for removed peers fails without transmission. Use a host scheduler for periodic sync if desired. Removing a directory contact also blocks future mail from that key unless it was separately pinned. With `--allow-unknown`, that sender is treated as unknown instead.

OpenShell authenticates each middleware request using short-lived, audience-bound tokens signed by the gateway. For a company gateway shared among multiple mailboxes, bind each middleware to its authorized sandbox using `clamclaw mail middleware --sandbox-id <sandbox-uuid>` (get the ID with `openshell sandbox get <name> -o json`). This restricts use of the host mailbox even by another validly authenticated sandbox. LDAP membership comes from the organization's own directory ACLs and the card signature. OpenShell's gateway private key stays with OpenShell.

See [RFC 2079](https://www.rfc-editor.org/rfc/rfc2079) and [Microsoft's labeledURI schema definition](https://learn.microsoft.com/en-us/windows/win32/adschema/a-labeleduri).

### Mail flow

```text
OpenClaw sandbox
  clamclaw mail send --sandbox alice,bob reply.md
       │ POST /submit (plaintext names and markdown)
       ▼
OpenShell supervisor ── denies other network routes
       │ authenticated Clamclaw middleware
       ├─ reject unknown peers or flagged content
       └─ encrypt to each peer, sign with host keys
       ▼
Local Postmaster submission (127.0.0.1:8444)
       │ verified encrypted envelopes in durable host outbox
       ├─ Alice online  → HTTPS POST /inbox → accepted receipt
       └─ Bob offline   → retry with backoff, even after restart
                                              │
                             Receiver verifies, decrypts, scans
                             clean → inbox; flagged → discarded or quarantine
```

The agent network policy permits only the local submission route. The middleware checks recipient names against the host peer list, scans the body, then produces one signed, encrypted envelope per recipient. The host worker rechecks the current peer list before delivery and retries the same ciphertext independently for each peer. The recipient's durable receipt prevents duplicate delivery even when the sender loses an acknowledgement or restarts. A removed peer or changed key prevents further attempts. `201 accepted` acknowledges receipt and processing, including quarantine, not that an agent read the message. There is no unauthenticated pull or online-ping endpoint.

### OpenShell setup

The default sandbox policy ships as `openshell/policy.yaml`: one route out (`/usr/bin/curl` may `POST /submit` to the mail port), handed to clamclaw and failing closed. `clamclaw mail policy` prints the same YAML. Copy it somewhere stable, then configure authenticated supervisor middleware:

```bash
clamclaw mail policy > ~/.openclaw/clamclaw-policy.yaml
./openshell/create-middleware-cert.sh   # in the package folder: $(npm root -g)/@velinxs/clamclaw
```

The certificate helper issues a local CA and TLS server certificate for `127.0.0.1` outside the workspace. Set `tls_ca_cert_path` in `openshell/gateway-middleware.toml` to the printed `middleware-ca.crt` path and append the block to the OpenShell gateway configuration. Start Clamclaw before the gateway:

```bash
clamclaw mail middleware
```

By default, the middleware reads the gateway public key from `~/.local/state/openshell/tls/jwt/public.pem`. Use `--gateway-public-key` and `--gateway-id` if your gateway uses a different location or ID. Clamclaw checks the gateway's pinned Ed25519 JWT signing key, issuer, audience, expiry and caller kind on every middleware RPC. OpenShell verifies the middleware TLS server certificate. Use Docker supervisor host networking for the loopback submission service. Native mail middleware and Postmaster reload the peer list for each request. Restart the plugin if you change its settings. `--insecure-local` exists only for isolated development, with an explicit matching plaintext OpenShell registration.

### OpenClaw plugin

```bash
openclaw plugins install . --accept-capabilities   # from a checkout; see Install for a package
openclaw plugins install @openclaw/openshell-sandbox
docker build -t clamclaw-agent:mail -f openshell/agent-image/Dockerfile.mail .
```

```json5
{
  agents: { defaults: { sandbox: { mode: "all", backend: "openshell", scope: "session", workspaceAccess: "rw" } } },
  plugins: { entries: {
    openshell: { enabled: true, config: { from: "clamclaw-agent:mail", mode: "mirror", policy: "/home/you/.openclaw/clamclaw-policy.yaml" } },
    clamclaw: { enabled: true, hooks: { allowConversationAccess: true, allowPromptModification: true }, config: { postmaster: {
      enabled: true, transport: "openshell", port: 8443, bind: "127.0.0.1"
    } } }
  } }
}
```

The hooks above grant this plugin conversation access and permission to add inbox notices to prompts. Review the plugin before granting them. Without conversation approval, OpenClaw 2026.12.13 blocked the notice hook even though the mail service started.

The plugin starts Postmaster (public inbox receiver and local submission/queue worker) and tells the agent about its inbox. Run `clamclaw mail serve` instead on a standalone human-operated peer. Expose only the public inbox port through your HTTP server or tunnel. The submission port is bound to loopback and should stay private.

### Action guard

The scanner judges what the agent reads. The action guard judges what it tries to do, through OpenClaw's `before_tool_call` hook, before any tool runs. Rules (not the classifier: commands aren't prose) look at the command, paths and content of each call for:

| Rule | Catches |
| --- | --- |
| `read-secret-file` | SSH and cloud keys, `.env` (not `.env.example`), `.netrc`, `.npmrc`, `*.pem`, `credentials.json`, clamclaw's own key folder |
| `pipe-to-shell` | `curl ... \| sh`, `wget ... \| bash`, `base64 -d ... \| sh` |
| `upload-data` | `curl -d/-F/-T`, `wget --post-*`, `scp`/`sftp`/`rsync` to a remote, `nc host port` |
| `persistence` | `authorized_keys`, `crontab`, `/etc/cron`, writes to `.bashrc`/`.zshrc`/`.profile` |
| `destructive` | `rm -rf /`, `rm -rf ~`, `mkfs`, `dd of=/dev/...`, `git push --force` |

Only the fields that run or touch something are checked (command, script, path, URL, patch), so a search query that mentions `.env` is not an action, and listing tools (`ls`, `glob`) may list secret files without reading them. A match pauses the run and asks the user to approve it once or deny it (2 minutes, then denied; with no one to ask, it is denied), with the reason and the command shown. Set `actionGuard: "block"` in the plugin config to refuse instead of asking, or `"off"` to disable it. Every match goes to the incident log as `source=tool_call via=action_guard`. Every quantifier in these rules is bounded, so a crafted 64 KB command is checked in milliseconds.

### Admin log and forensic records

Every injection clamclaw catches is logged, wherever it was caught: a tool result, incoming mail, mail blocked by the OpenShell middleware, or a blocked `clamclaw mail send` on the host. The gateway process and the middleware process append to the same file, one line per incident:

```text
2026-12-19T19:29:59.017Z source=mail_in via=postmaster verdict=malicious rules=credential-exfiltration score=0.987 claw=molty tool=- from=unknown-8a1b2c3d to=molty record=-
```

The line says where, what and who, but never the message text, because injected text often carries the secrets the attacker was trying to pull. It is written to `~/.openclaw/clamclaw/incidents.log` (mode 0600), or to the path in `CLAMCLAW_INCIDENT_LOG`.

To keep the full text for review, incident response or training data, set an age public key whose private key stays with the people who run the claws, not on the host:

```bash
export CLAMCLAW_FORENSICS_RECIPIENT=age1...                  # turns forensic records on
export CLAMCLAW_FORENSICS_DIR=/var/lib/clamclaw/forensics    # optional, default ~/.openclaw/clamclaw/forensics
export CLAMCLAW_FORENSICS_URL=https://forensics.example/in   # optional upload, see below
export CLAMCLAW_FORENSICS_TOKEN=...                          # optional bearer token for the upload
```

Each incident then also becomes one standard age file, named in the log line's `record=` field. The host and the agent can write these records but cannot read them. Open one with `age -d -i operator-key.txt <record>.age`. With `CLAMCLAW_FORENSICS_URL`, each record is POSTed to that HTTPS endpoint (`content-type: application/octet-stream`, file name in `x-clamclaw-record`) and the local copy is deleted once the endpoint answers 2xx; failed uploads stay local and are retried with the next record. Set these variables for both the OpenClaw gateway and `clamclaw mail middleware`; [`.env.example`](.env.example) lists them all with notes on loading them. An invalid key or a non-HTTPS URL turns forensic records off with a warning in the log; the incident log keeps working.

### Everyday commands

```bash
clamclaw mail send alice,bob reply.md   # host: scans and queues; requires running Postmaster for delivery
clamclaw mail outbox                   # pending attempts and terminal failures
clamclaw mail sync                     # request immediate retry of pending mail
clamclaw mail inbox                    # list received markdown
clamclaw mail inbox <filename>         # read a message
clamclaw mail sent                     # delivery receipts
```

Keep `~/.openclaw/clamclaw` outside the agent workspace. The maximum submitted markdown is 32 KiB and a batch supports up to 16 recipients. Each pending envelope is encrypted to its recipient, stored in `outbox/pending/` and retried with capped exponential backoff. After acknowledgement the envelope is removed and a small host-only delivery receipt is stored in `outbox/sent/`. By default the sender cannot decrypt sent ciphertext and no body is archived. Choose `clamclaw mail init <name> --archive-sent` to keep a separate self-encrypted copy, then use `clamclaw mail sent <id>` to read it. Mail is always signed and recipient-encrypted. Contact cards are public and signed. The v1 Clamclaw envelope signs every field and is intentionally distinct from historical mail formats. Both claws must run the current version.

Tool-result middleware is registered for the `openclaw`, `codex` and `agentsapi` runtimes. OpenAI models run on the Codex runtime in current OpenClaw; tools that are native to Codex itself (not OpenClaw tools) cannot be rewritten by any plugin.

## Scanner CLI

Prompt-injection scanning for what agents hand each other: markdown mail and shared markdown context files, plus anything else an agent is about to read. Think clamscan, but the signatures are for malicious context instead of malware. Name: clam (clamscan) + claw (OpenClaw).

## How it works

1. **Normalize.** Exposes text a human would not see but a model would: zero-width and bidi characters, Unicode tag smuggling (U+E0000 block), HTML comments, HTML entities, fullwidth lookalikes (NFKC), and readable text hidden in base64.
2. **Rules.** Regex signatures in `rules/default.toml` (15 rules: instruction override, jailbreak personas, hide-from-user, credential exfiltration, pipe-to-shell, markdown image exfil, encoded payloads, and more). Add your own with `--rules my.toml`.
3. **Classifier.** Two choices, both run on CPU with transformers.js (ONNX Runtime):
   - `accurate` (default): [`Horizon-Labs/prompt-injection-guard-small`](https://huggingface.co/Horizon-Labs/prompt-injection-guard-small) by Horizon Labs (Apache-2.0), a 141M-parameter ModernBERT, int8, scored over 2,048-token windows that overlap by 512. Downloaded once (268 MB) by `clamclaw model fetch` or by the plugin on first start, pinned to one revision, and every file is checked against a pinned SHA-256. It lives in `~/.cache/clamclaw/models/` (or `CLAMCLAW_MODEL_DIR`).
   - `fast`: [`marklkelly/bert-tiny-injection-detector`](https://huggingface.co/marklkelly/bert-tiny-injection-detector) by marklkelly (Apache-2.0), a 4.4M-parameter BERT over 48-token windows. It ships in the package with its LICENSE and NOTICE. It scores instruction-heavy docs near 1.0, so clamclaw only uses it on mail.
4. **Verdict.** High rule hit: `malicious`. Medium hit: `suspicious`, or `malicious` if the classifier agrees. A classifier hit alone: `suspicious`.

Where each runs:

| Input | Rules | Classifier |
| --- | --- | --- |
| Mail from unknown senders (refused unless `--allow-unknown`) and peers added without `--trust` | yes | required: accurate, or fast until accurate is downloaded; if neither loads, the mail is flagged |
| Mail from trusted peers, outgoing mail | yes | no |
| Tool results | yes | accurate only, first 16 KB; a hit wraps the result in a `[CLAMCLAW NOTICE <random tag>] ... [END CLAMCLAW NOTICE <tag>]` block |
| `clamclaw scan` | yes | with `--strict` (`--fast` picks the small model) |

Pick the model in the plugin config with `scanner: { model: "accurate" | "fast", download: true }`, and for the mail middleware with `clamclaw mail middleware --model fast`.

## Use

```bash
clamclaw scan notes.md docs/            # files and directories (links inside directories are not followed)
cat message.txt | clamclaw scan - --strict
clamclaw scan inbox/ --json             # one JSON object per input
clamclaw scan shared/ --quarantine q/   # move flagged files, JSON report next to each
```

Exit codes: `0` nothing found, `1` suspicious or malicious found, `2` error. Binary files and links found while walking directories are skipped and counted in the summary. Files are read up to `--max-bytes` (4 MiB default); larger files report `truncated: true`.

## Benchmark: scanning saved docs

`clamclaw scan` (rules only) on 178 real OpenClaw, OpenShell, NemoClaw and DEV pages saved while building this: under a second, 5 flagged. Four are install pages with `curl ... | sh` one-liners (an agent told to run those would execute a remote script). The fifth is OpenClaw's own prompt-injection guide, which quotes real injection examples.

## Demo

See the [demo video](../demo/clamclaw-v2-final.mp4), [how it was recorded](../demo/v2/README.md) and the [mail audit](../docs/MAIL-AUDIT.md).

## Credits

- Mail design adapted from OpenFused, the author's earlier project. The current signed envelope is clamclaw's own.
- Supervisor middleware protocol from NVIDIA OpenShell v0.1.9, Apache-2.0 (see `proto/LICENSE`).
- Accurate classifier: [`Horizon-Labs/prompt-injection-guard-small`](https://huggingface.co/Horizon-Labs/prompt-injection-guard-small) by Horizon Labs (Apache-2.0), used unmodified at a pinned revision, fine-tuned from [`jhu-clsp/mmBERT-small`](https://huggingface.co/jhu-clsp/mmBERT-small) (MIT). Its LICENSE and NOTICE are downloaded with it.
- Fast classifier: [`marklkelly/bert-tiny-injection-detector`](https://huggingface.co/marklkelly/bert-tiny-injection-detector) by marklkelly (Apache-2.0), used unmodified at a pinned revision, with the block threshold from its model card. Distilled from [`protectai/deberta-v3-small-prompt-injection-v2`](https://huggingface.co/protectai/deberta-v3-small-prompt-injection-v2) and built on [`prajjwal1/bert-tiny`](https://huggingface.co/prajjwal1/bert-tiny) (MIT). Its LICENSE and NOTICE ship in `models/bert-tiny-injection-detector/`.
- Encryption: [age](https://age-encryption.org) via the `age-encryption` package.
- Inference and tokenization: [transformers.js](https://github.com/huggingface/transformers.js).
- An earlier Rust version of the engine (same rules and tests) is in git history under `scanner/`.

