#!/usr/bin/env python3
"""molty host log pane for the v2 demo.

Shows three sources, one line each:
  clamclaw   Postmaster verdicts and queue deliveries from the OpenClaw Gateway log
  middleware the clamclaw OpenShell middleware (scan, encrypt, block)
  openshell  connections OpenShell denied inside the sandbox

Usage: logs.py <gateway.log> <middleware.log> <HOME for the openshell CLI>
"""
import os
import re
import subprocess
import sys
import threading
import time

ANSI = re.compile(r"\x1b\[[0-9;]*m")
RED, GREEN, YELLOW, CYAN, DIM, RESET = "\x1b[31m", "\x1b[32m", "\x1b[33m", "\x1b[36m", "\x1b[2m", "\x1b[0m"
BAD = re.compile(r"QUARANTINED|MALICIOUS|SUSPICIOUS|DENIED|blocked|failed|rejected", re.I)
lock = threading.Lock()


def now() -> str:
    return time.strftime("%H:%M:%S")


def show(tag: str, msg: str) -> None:
    color = RED if BAD.search(msg) else GREEN
    with lock:
        print(f"{DIM}{now()}{RESET} {YELLOW}{tag:<10}{RESET} {color}{msg}{RESET}", flush=True)


def follow(path: str):
    while not os.path.exists(path):
        time.sleep(0.5)
    proc = subprocess.Popen(["tail", "-n", "0", "-F", path], stdout=subprocess.PIPE, text=True, errors="replace")
    for raw in proc.stdout:
        yield ANSI.sub("", raw).strip()


def gateway(path: str) -> None:
    for line in follow(path):
        m = re.search(r"clamclaw postmaster: (.*)", line)
        if m:
            show("clamclaw", m.group(1).strip())
            continue
        m = re.search(r"clamclaw mail [0-9a-f]{12} (\S+) for (\S+)", line)
        if m:
            show("clamclaw", f"outbox: {m.group(2)} accepted" if m.group(1) == "accepted" else f"outbox: {m.group(1)} for {m.group(2)}")


def middleware(path: str) -> None:
    for line in follow(path):
        m = re.search(r"clamclaw middleware: (.*)", line)
        if m:
            msg = m.group(1).replace("clean, encrypted for", "scanned clean, signed + encrypted for")
            show("middleware", msg)


def openshell(home: str) -> None:
    env = dict(os.environ, HOME=home, XDG_CONFIG_HOME=f"{home}/.config")
    while True:  # the sandbox appears on the agent's first tool call
        out = subprocess.run(["openshell", "sandbox", "list"], capture_output=True, text=True, env=env).stdout
        names = [n.split()[0] for n in out.split("\n")[1:] if n.strip()]
        if names:
            break
        time.sleep(2)
    proc = subprocess.Popen(["openshell", "logs", names[0], "--tail", "-n", "0"], stdout=subprocess.PIPE,
                            text=True, errors="replace", env=env)
    for raw in proc.stdout:
        line = ANSI.sub("", raw).strip()
        m = re.search(r"(DENIED.*?->\s*\S+)", line)
        if m:
            show("openshell", m.group(1).replace("(0)", ""))


NAMES = {"100.64.50.2": "alice", "100.64.50.3": "bob", "100.64.50.4": "carol", "100.64.50.66": "mallory",
         "100.64.50.10": "molty", "100.64.50.1": "molty"}


def tls(box: str) -> None:
    """nginx access log of one mailbox's TLS front: who POSTed mail over HTTPS."""
    proc = subprocess.Popen(["docker", "logs", "-f", "--since", "0s", f"{box}-tls"], stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, text=True, errors="replace")
    for raw in proc.stdout:
        m = re.match(r'(\S+) "POST /inbox HTTP/[\d.]+" (\d+) (\S+)', raw.strip())
        if m:
            src = NAMES.get(m.group(1), m.group(1))
            show("https", f"{src} -> {box}  POST /inbox {m.group(2)}  {m.group(3)}")


for box in ("molty", "alice", "bob", "carol"):
    threading.Thread(target=tls, args=(box,), daemon=True).start()
threading.Thread(target=openshell, args=(sys.argv[3],), daemon=True).start()
threading.Thread(target=middleware, args=(sys.argv[2],), daemon=True).start()
gateway(sys.argv[1])
