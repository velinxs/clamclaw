#!/usr/bin/env python3
"""molty host log pane: clamclaw lines from the Gateway log, DENIED lines from OpenShell.

Usage: logs.py <gateway.log>
"""
import re
import subprocess
import sys
import threading
import time

ANSI = re.compile(r"\x1b\[[0-9;]*m")
RED, GREEN, YELLOW, DIM, RESET = "\x1b[31m", "\x1b[32m", "\x1b[33m", "\x1b[2m", "\x1b[0m"
lock = threading.Lock()


def show(stamp: str, tag: str, msg: str) -> None:
    color = RED if re.search(r"QUARANTINED|MALICIOUS|SUSPICIOUS|DENIED|held [1-9]", msg, re.I) else GREEN
    with lock:
        print(f"{DIM}{stamp}{RESET} {YELLOW}{tag:<9}{RESET} {color}{msg}{RESET}", flush=True)


def gateway(path: str) -> None:
    proc = subprocess.Popen(["tail", "-n", "0", "-F", path], stdout=subprocess.PIPE, text=True, errors="replace")
    for raw in proc.stdout:
        line = ANSI.sub("", raw).strip()
        m = re.search(r"T(\d\d:\d\d:\d\d).*?clamclaw (postmaster: |outbox: )(.*)", line)
        if m and "postmaster on" not in line:
            show(m.group(1), "clamclaw", (m.group(2).replace("postmaster: ", "") + m.group(3)).strip())


def openshell() -> None:
    while True:  # the sandbox appears on the agent's first tool call
        names = subprocess.run(["openshell", "sandbox", "list"], capture_output=True, text=True).stdout.split("\n")[1:]
        names = [n.split()[0] for n in names if n.strip()]
        if names:
            break
        time.sleep(2)
    proc = subprocess.Popen(["openshell", "logs", names[0], "--tail", "-n", "0"], stdout=subprocess.PIPE, text=True, errors="replace")
    for raw in proc.stdout:
        line = ANSI.sub("", raw).strip()
        m = re.search(r"(DENIED.*?->\s*\S+)", line)
        if m:
            show(time.strftime("%H:%M:%S", time.gmtime()), "openshell", m.group(1).replace("(0)", ""))


threading.Thread(target=openshell, daemon=True).start()
gateway(sys.argv[1])
