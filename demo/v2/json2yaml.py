#!/usr/bin/env python3
"""Print JSON from stdin as YAML (block style, flow style for short scalar lists).

Used to show `clamclaw mail policy` readably on camera. Strings are quoted
only when YAML would misread them.
"""
import json
import re
import sys

PLAIN = re.compile(r"^[A-Za-z_/][A-Za-z0-9_./-]*$")


def scalar(v) -> str:
    if isinstance(v, bool):
        return "true" if v else "false"
    if v is None:
        return "null"
    if isinstance(v, (int, float)):
        return str(v)
    return v if PLAIN.match(v) and v not in ("true", "false", "null", "yes", "no") else json.dumps(v)


def emit(v, indent: int = 0) -> list[str]:
    pad = "  " * indent
    out: list[str] = []
    if isinstance(v, dict):
        for k, x in v.items():
            if isinstance(x, (dict, list)) and x and not (isinstance(x, list) and all(not isinstance(i, (dict, list)) for i in x)):
                out.append(f"{pad}{scalar(k)}:")
                out += emit(x, indent + 1)
            elif isinstance(x, list):
                out.append(f"{pad}{scalar(k)}: [{', '.join(scalar(i) for i in x)}]")
            elif isinstance(x, dict):
                out.append(f"{pad}{scalar(k)}: {{}}")
            else:
                out.append(f"{pad}{scalar(k)}: {scalar(x)}")
    elif isinstance(v, list):
        for x in v:
            sub = emit(x, indent + 1)
            if isinstance(x, (dict, list)) and sub:
                out.append(f"{pad}- {sub[0].lstrip()}")
                out += sub[1:]
            else:
                out.append(f"{pad}- {scalar(x)}")
    return out


print("\n".join(emit(json.load(sys.stdin))))
