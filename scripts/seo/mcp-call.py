#!/usr/bin/env python3
"""Call one tool on a stdio MCP server from .mcp.json, from the shell.

    python3 -I scripts/seo/mcp-call.py <server> [<tool> '<json-args>']

With only <server>, lists the server's tools. Used by the weekly SEO / GEO
scheduled task when the session did not load .mcp.json (it was not started
in this repository), and to test that the ga4 and gsc servers start.

Standard library only. Prints the tool result as JSON on stdout. Exit codes:
0 the call returned, 1 the server failed to start or answer, 2 the tool
reported an error (isError).
"""
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def expand(value: str) -> str:
    return value.replace("${HOME}", os.environ.get("HOME", "")).replace("$HOME", os.environ.get("HOME", ""))


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__, file=sys.stderr)
        return 1
    servers = json.loads((ROOT / ".mcp.json").read_text())["mcpServers"]
    if argv[0] not in servers:
        print(f"unknown server {argv[0]!r}; known: {', '.join(servers)}", file=sys.stderr)
        return 1
    cfg = servers[argv[0]]
    env = dict(os.environ)
    env.update({k: expand(v) for k, v in cfg.get("env", {}).items()})
    proc = subprocess.Popen(
        [cfg["command"], *cfg.get("args", [])],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env=env,
        text=True,
    )

    def send(msg: dict) -> None:
        assert proc.stdin
        proc.stdin.write(json.dumps(msg) + "\n")
        proc.stdin.flush()

    def recv() -> dict:
        assert proc.stdout
        while True:
            line = proc.stdout.readline()
            if not line:
                err = proc.stderr.read()[-1500:] if proc.stderr else ""
                raise RuntimeError(f"server closed the connection. stderr tail:\n{err}")
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                continue
            if "id" in msg:
                return msg

    try:
        send({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
            "protocolVersion": "2025-06-18", "capabilities": {},
            "clientInfo": {"name": "ankora-seo-mcp-call", "version": "1"}}})
        recv()
        send({"jsonrpc": "2.0", "method": "notifications/initialized"})
        if len(argv) == 1:
            send({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
            tools = recv()["result"]["tools"]
            print(json.dumps([t["name"] for t in tools], indent=1))
            return 0
        args = json.loads(argv[2]) if len(argv) > 2 else {}
        send({"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": argv[1], "arguments": args}})
        msg = recv()
    except RuntimeError as e:
        print(str(e), file=sys.stderr)
        return 1
    finally:
        proc.terminate()

    if "error" in msg:
        print(json.dumps(msg["error"], ensure_ascii=False, indent=1))
        return 2
    result = msg["result"]
    texts = [c.get("text", "") for c in result.get("content", []) if c.get("type") == "text"]
    out = []
    for t in texts:
        try:
            out.append(json.loads(t))
        except json.JSONDecodeError:
            out.append(t)
    print(json.dumps(out[0] if len(out) == 1 else out, ensure_ascii=False, indent=1))
    # The gsc server reports failures as text with isError false; treat a
    # leading "Error" as an error too.
    failed = result.get("isError") or any(isinstance(t, str) and t.startswith("Error") for t in texts)
    return 2 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
