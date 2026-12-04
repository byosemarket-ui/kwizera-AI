#!/usr/bin/env python3
"""Read-only baseline: PID cmdline, E4 env, contract versions."""
from __future__ import annotations

import os
import subprocess
import sys


def main() -> int:
    pid = subprocess.check_output(
        ["systemctl", "show", "kwizera-ai.service", "-p", "MainPID", "--value"],
        text=True,
    ).strip()
    print(f"PID={pid}")
    with open(f"/proc/{pid}/cmdline", "rb") as f:
        cmdline = f.read().replace(b"\0", b" ").decode("utf-8", "replace").strip()
    print(f"CMDLINE={cmdline}")
    with open(f"/proc/{pid}/environ", "rb") as f:
        env = f.read().split(b"\0")
    for item in env:
        if item.startswith(b"KWIZERA_E4_POLICY_ENFORCEMENT="):
            print(item.decode("utf-8", "replace"))
            break
    else:
        print("KWIZERA_E4_POLICY_ENFORCEMENT=<absent>")
    roots = [
        "dist/ai/market-data/mt5-hfm/mif/analysis/market-structure/contracts.js",
        "dist/ai/market-data/mt5-hfm/mif/analysis/market-structure/swing-graph-contracts.js",
    ]
    for path in roots:
        if not os.path.exists(path):
            print(f"MISSING {path}")
            continue
        with open(path, "rb") as f:
            data = f.read().decode("utf-8", "replace")
        for token in (
            "CONTRACT_VERSION",
            "IDENTITY_HASH_VERSION",
            "GRAPH_WRITE_CONTRACT_VERSION",
            "ASSESSMENT_CONTRACT_VERSION",
        ):
            if token in data:
                # print nearby assignment snippets
                idx = 0
                while True:
                    i = data.find(token, idx)
                    if i < 0:
                        break
                    snippet = data[i : i + 80].replace("\n", " ")
                    print(f"{path}:{snippet}")
                    idx = i + len(token)
    return 0


if __name__ == "__main__":
    sys.exit(main())
