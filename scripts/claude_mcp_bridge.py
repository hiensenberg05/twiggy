"""Lightweight stdio -> Streamable HTTP MCP bridge for Claude Desktop.

Reads newline-delimited JSON-RPC messages from stdin, forwards them to
TWIGGY_MCP_URL with Authorization: Bearer <TWIGGY_MCP_TOKEN>, extracts the
JSON-RPC payload (handles both JSON and SSE 'data:' frames), and writes one
line of JSON to stdout per request (ignoring notifications with no id).
"""

import json
import os
import sys
import httpx

MCP_URL = os.environ.get("TWIGGY_MCP_URL", "http://127.0.0.1:8001/mcp/")
MCP_TOKEN = os.environ.get("TWIGGY_MCP_TOKEN", "")
TIMEOUT = 45.0


def _extract_json_messages(resp: httpx.Response) -> list[str]:
    ctype = resp.headers.get("content-type", "").lower()
    text = resp.text.strip()
    if not text:
        return []
    if "text/event-stream" in ctype or text.startswith("event:") or text.startswith("data:"):
        out = []
        for line in text.splitlines():
            if line.startswith("data:"):
                payload = line[5:].strip()
                if payload and payload != "[DONE]":
                    out.append(payload)
        return out
    return [text]


def main() -> None:
    if hasattr(sys.stdin, "reconfigure"):
        sys.stdin.reconfigure(encoding="utf-8")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")

    if not MCP_TOKEN:
        sys.stderr.write("TWIGGY_MCP_TOKEN is not set.\n")
        sys.stderr.flush()
        sys.exit(1)

    headers = {
        "Authorization": f"Bearer {MCP_TOKEN}",
        "Accept": "application/json, text/event-stream",
        "Content-Type": "application/json",
    }

    with httpx.Client(timeout=TIMEOUT) as client:
        for raw_line in sys.stdin:
            line = raw_line.strip()
            if not line:
                continue
            try:
                req = json.loads(line)
            except json.JSONDecodeError:
                continue

            req_id = req.get("id")
            try:
                resp = client.post(MCP_URL, headers=headers, json=req)
                if resp.status_code == 202:
                    continue
                if resp.status_code >= 400:
                    if req_id is not None:
                        err = {
                            "jsonrpc": "2.0",
                            "id": req_id,
                            "error": {
                                "code": -32000,
                                "message": f"HTTP {resp.status_code}: {resp.text[:300]}",
                            },
                        }
                        sys.stdout.write(json.dumps(err, ensure_ascii=True) + "\n")
                        sys.stdout.flush()
                    continue

                messages = _extract_json_messages(resp)
                for msg in messages:
                    # Normalize to ASCII-safe JSON so Windows codepages can never break stdio
                    try:
                        parsed = json.loads(msg)
                        safe_line = json.dumps(parsed, ensure_ascii=True)
                    except json.JSONDecodeError:
                        safe_line = msg
                    sys.stdout.write(safe_line + "\n")
                    sys.stdout.flush()
            except Exception as exc:
                if req_id is not None:
                    err = {
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "error": {"code": -32001, "message": str(exc)},
                    }
                    sys.stdout.write(json.dumps(err, ensure_ascii=True) + "\n")
                    sys.stdout.flush()


if __name__ == "__main__":
    main()
