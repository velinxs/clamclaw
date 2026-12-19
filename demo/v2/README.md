# Demo v2: live terminal recording, clamclaw mail over an HTTPS LAN

Same method as v1 take 6: a virtual X screen, one xterm running tmux, and ffmpeg
grabbing the screen. Every command really runs. tmux only types it in. No OpenFused:
every mailbox runs clamclaw's own mail server and CLI.

| File | What it does |
| --- | --- |
| `setup.sh` | Builds the whole lab from scratch (about 1 minute once images exist) |
| `record.sh` | Drives the panes and records `~/clamclaw-demo/clamclaw-v2-raw.mp4` |
| `logs.py` | Bottom-right pane: TLS hops, Postmaster verdicts, middleware, OpenShell denials |
| `narration.txt` | Narration lines, timed against `../clamclaw-v2-live.mp4` |
| `narrate.py` | TTS (OpenAI `gpt-4o-mini-tts`, voice marin) plus freeze-frame holds, giving `../clamclaw-v2-narrated.mp4` |
| `sockfwd.py` | Lets molty's TLS front reach the loopback Postmaster through a Unix socket |
| `json2yaml.py` | Prints `clamclaw mail policy` as YAML for the camera |
| `peer.Dockerfile` | Peer image: Node, curl and a `clamclaw` wrapper |

## Topology

```text
clamclaw-lan  (Docker bridge 100.64.50.0/24; each box has its own network namespace)
  molty   https://100.64.50.10  nginx TLS -> unix socket -> host Postmaster (127.0.0.1:8443)
  alice   https://100.64.50.2   nginx TLS -> clamclaw mail serve (127.0.0.1:8443)  trusted
  bob     https://100.64.50.3   same                                               known
  carol   https://100.64.50.4   same                                               known
  mallory https://100.64.50.66  same                          molty never pinned her key

molty host
  OpenClaw Gateway (gpt-5.4-mini) + clamclaw plugin (Postmaster, queue, tool-result scan)
  OpenShell 0.1.9 gateway, Docker driver, sandbox image clamclaw-agent:mail
  clamclaw mail middleware (TLS + gateway JWT) on 127.0.0.1:50051
  sandbox policy: curl may only POST /submit to host.openshell.internal:8444, through the middleware
```

Only TLS is on the LAN. Every mail server listens on loopback, and the host
exposes no port to the bridge (the workstation firewall drops bridge-to-host
traffic, so molty's TLS front is a container on the LAN too). Certificates come
from a throwaway CA in `~/clamclaw-demo/tls` that only lasts 30 days.

## Run

```bash
export OPENAI_API_KEY=...            # model and TTS
demo/v2/setup.sh                     # uses sudo once to install /etc/clamclaw/policy.yaml
DISPLAY_NUM=:99 demo/v2/record.sh ~/clamclaw-demo/take.mp4
python3 demo/v2/narrate.py ~/clamclaw-demo/take.mp4 demo/clamclaw-v2-narrated.mp4
```

If you record a new take, retime `narration.txt`. The model's wording changes between runs.

Requirements: Docker, Xvfb, xterm, tmux, ffmpeg, JetBrains Mono, Node 24.16+
(`NODE_BIN`, default `~/.local/opt/node24/bin`) with `openclaw@2026.12.13`,
`openshell` and `openshell-gateway` 0.1.9 on PATH, a built clamclaw
(`npm run build`, `models/fetch.sh`), and the `clamclaw-agent:mail` and
`clamclaw-peer:demo` images.

OpenClaw state for molty lives in `~/clamclaw-demo/home` (its own HOME). Your
real `~/.openclaw` is not touched.
