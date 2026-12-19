# Clamclaw mail audit (2026-12-18)

## Architecture and usage decisions

| Question | Current behavior |
| --- | --- |
| Discovery | A claw shares a public HTTPS URL and a signed address card. `mail peer add` previews the card and requires independent confirmation of a full, two-key SHA-256 fingerprint to add it. Organizations can optionally sync signed cards from existing LDAP servers. |
| Who can send? | Only a valid Clamclaw envelope encrypted to this mailbox, signed with a real Ed25519 key. Unknown senders are treated as untrusted, scanned with rules and the classifier, or rejected entirely with `--known-only`. A valid signature alone does not make an unknown sender trusted. |
| One to many | `mail send alice,bob note.md` prepares separate ciphertext and retry state for each peer. Limits are 16 names and 32 KiB of UTF-8 Markdown per submission. |
| Offline peer | Postmaster stores the approved encrypted envelope under the host `outbox/pending/`, retries with backoff up to 60 seconds, resumes on startup, and allows `mail sync` to request an immediate retry. Each recipient progresses independently. No public pull or ping endpoint. |
| Sent history | Delivery receipts remain on the host. Recipient ciphertext is removed after acknowledgement. Optional `--archive-sent` at initialization creates a distinct self-encrypted copy that the sender can read using `mail sent <id>`. Off by default. |
| What does accepted mean? | Receiver verified, decrypted and processed the message, possibly quarantining it. A matching receipt or duplicate response is sufficient for retry completion. It is not a read receipt. |
| Signed-only messages | Public contact cards are signed. Mail requires recipient encryption and a versioned signature covering the whole envelope. Plaintext mail is rejected. Fan-out encrypts separately. |
| Key changes | Confirm a new fingerprint after removing and re-adding the peer. An envelope bound to an old recipient key cannot be delivered under a new identity. Failed encrypted envelopes remain host-side, and an optional sender archive permits recovering the original body. |

## Reproduced defects and fixes

- Changing the encryption flag or advertised encryption key left the previous signature valid. The new domain-separated envelope signs the sender name, timestamp, signing key, encryption key, recipient, encryption flag, ciphertext and version. Ciphertext is still standard age. Tampered ciphertext fails signature verification or authenticated decryption.
- Restarting Postmaster allowed replays, and 40 simultaneous accepted messages produced only 39 inbox files. Persistent ciphertext-derived message IDs and stable atomic filenames prevent replay and same-millisecond overwrite; retry refreshes the signed timestamp without changing the ID.
- A legacy outbox symlink could read and send a host-only markdown file. The legacy handler now pins its directory, refuses symlinks and nonregular files, bounds reads, and refuses HTTP redirects. The current OpenShell transport does not call this legacy handler. (Outbox mode was removed on 19 December; mail now leaves only through OpenShell.)
- Untrusted mail could fall through to rules-only scanning when the classifier was absent. It now quarantines in that case. Untrusted requests have a smaller size cap and a four-scan concurrency limit.
- The role-impersonation regex stalled on 32 KiB of whitespace. Reworked ambiguous regexes and replaced repeated HTML comment searches with linear traversal. Adversarial whitespace, role prefixes, repeated image delimiters and unterminated comments now scan in approximately 2–11 ms on this workstation.
- The original plaintext middleware endpoint accepted local callers without authentication. The default registration now uses TLS and verifies OpenShell's pinned extension JWT claims on every RPC. An unauthenticated Describe and request stream both returned gRPC `UNAUTHENTICATED` (16).
- Private key files must have owner-only access, key pairs are checked on load, key generation refuses overwriting an existing key directory, and a store nested inside the agent workspace is rejected.

## Verification

- Real Docker/OpenShell 0.1.9 test with authenticated TLS middleware: a single sandbox send to Bob and Carol returned two queue IDs; both receivers verified, decrypted and received the mail. Prompt injection and an unknown recipient each returned HTTP 403 from middleware. A direct attempt to POST `/sync` returned HTTP 403 from OpenShell policy.
- 40 concurrent messages from one sender delivered without losing a file. Eight independent senders delivered 48 concurrent messages to one receiving mailbox.
- Offline recipient: the other recipient delivered immediately, the offline recipient remained pending, and a restarted worker delivered the stored ciphertext when the receiver returned. Simulated lost delivery acknowledgement resolved against the receiver's persistent duplicate receipt without a second inbox item. Refreshing a signed timestamp did not bypass deduplication.
- Wrong-recipient and sender decryption attempts failed. Optional self-encrypted archive decrypted only with the sender's key. Tampered card keys and incorrect fingerprints were rejected.
- `npm audit --omit=dev` returned zero reported vulnerabilities. The unit and integration suite and TypeScript build pass. The live test exercised standalone local Postmasters; a full OpenClaw-to-OpenClaw multi-machine run and final video still need to be recorded.

## Security and UX boundaries to disclose

- A scan is heuristic. Even a verified peer may be compromised, and an agent may intentionally disclose accessible information to an authorized peer. OpenShell enforces filesystem and network permissions independently.
- Age encrypts message content, not routing metadata or timing. Use HTTPS for public delivery to authenticate the endpoint and protect metadata in transit. Compromise of a long-lived recipient key can expose previously captured ciphertext; this is not a ratcheting messaging protocol.
- Pending files and received raw envelopes are encrypted, while clean workspace Markdown and quarantine report excerpts exist on the host filesystem. Keep workspace and host storage permissions appropriate. Back up private keys securely; lost recipient keys cannot decrypt old mail.
- A peer behind NAT needs its own public HTTP(S) endpoint or tunnel. Each public endpoint is operator-controlled. A reverse proxy can share one apparent IP across senders and trigger the receiver's rate limit; queue retries handle temporary 429/503 responses.
- The current queue is capped at 1,000 pending recipient envelopes. The host must have persistent storage and Postmaster must run for delivery. Permanent failure is surfaced by `mail outbox`. Automatic archive retention, a public discovery directory, attachments, group membership and read receipts are intentionally outside this small mail protocol.
- Local audit ran under Node 24.14.0; the package and target OpenClaw version require Node 24.16+ for the final full-agent demo.

## Demo follow-up

Record the updated workflow on separate OpenClaw hosts, use the new Gemini-generated intro if suitable, and narrate the successful encrypted fan-out, an offline peer returning, malicious-content denial, and OpenShell's independent policy denial. The existing video shows the historical transport. TTS can use the available OpenAI or Cloudflare Workers AI provider.

## LDAP discovery and OpenShell mailbox identity (18 December)

Clamclaw uses existing LDAP infrastructure and a self-signed address card in the standard RFC 2079 `labeledURI` attribute. Administrators approve the card through their existing LDAP ACLs. The host runs `mail directory sync` over verified TLS, verifies the complete snapshot before updating local peers, and keeps manually pinned peers separate. Discovered peers receive strict scanning. There is no Clamclaw keyserver.

Verified with OpenLDAP in a separate Docker container using a dedicated OU, TLS, and a read-only account. Jane discovered John's contact while his mailbox was offline. An untrusted CA and a modified signed card each caused a failed sync without changing existing contacts. Removing the LDAP entry and syncing removed John and blocked delivery of his queued ciphertext. After re-adding John, a real OpenShell 0.1.9 sandbox bound to Jane's mailbox ID queued mail to him, while another authenticated sandbox received HTTP 403 with `unauthorized_sandbox`. The gateway signing private key was never imported by Clamclaw.

The LDAP integration uses standard attributes supported by Active Directory, Samba AD and OpenLDAP. OpenLDAP was tested live. AD/Samba deployment and Kerberos authentication have not been tested here. Synchronization is host-initiated by command or host scheduler, and revocation takes effect on a successful sync. A2A Agent Cards and A2A transport are outside this implementation.
