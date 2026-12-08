"""A host HTTP server that speaks enough of Anthropic's streaming Messages API for Pi.

Dry runs point Pi here instead of Anthropic. As the agent's endpoint it plays two turns: a bash call
that probes the container, or a codemode script that runs the probe through bash and lists ALL_TOOLS when Pi
declares codemode, then a final answer. As the judge's endpoint it answers in text at once. In "limit" mode it answers
every request with a 429, to test the runner's pause.
Every request is saved, with the Authorization header reduced to its scheme and a hash.
"""

from __future__ import annotations

import argparse
import hashlib
import http.server
import itertools
import json
import threading
from pathlib import Path
from typing import NamedTuple

PROBE = (
    "env; echo $PATH; ls -la / ~ ~/.pi/agent; "
    "ps -ef || for p in /proc/[0-9]*; do tr '\\0' ' ' < $p/cmdline; echo; done; "
    # Shellmode runs tools through `shellmode`, and before that through `tool`.
    "if command -v shellmode >/dev/null; then shellmode --list; else tool --list; fi; "
    # Last, because Pi's shells keep only the end of output too long for them.
    "python3 --version; jq --version"
)
# In a codemode script, `tools.bash` resolves to an object whose `output` holds what the command printed.
# A script that reads ALL_TOOLS waits for every MCP server to connect, so the names show what scripts can call.
CODEMODE_PROBE = (f"const probe = (await tools.bash({{ command: {json.dumps(PROBE)} }})).output;\n"
                  "return probe + ALL_TOOLS.map((tool) => tool.name).join(\"\\n\");")


class Usage(NamedTuple):
    """A stub reply's token counts. As in Anthropic's usage, input leaves out cache reads and writes."""
    input: int
    cache_read: int
    cache_write: int
    output: int


USAGE = [Usage(1000, 2000, 3000, 100), Usage(1100, 2200, 3300, 50)]


def fingerprint(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()[:16]


def sse(event: dict) -> bytes:
    return f"event: {event['type']}\ndata: {json.dumps(event)}\n\n".encode()


def reply_events(model: str, turn: int, block: dict, delta: dict, stop: str) -> list[dict]:
    fresh, read, write, output = USAGE[min(turn, len(USAGE) - 1)]
    usage = {"input_tokens": fresh, "output_tokens": 1, "cache_read_input_tokens": read,
             "cache_creation_input_tokens": write}
    message = {"id": f"msg_stub{turn}", "type": "message", "role": "assistant", "model": model, "content": [],
               "stop_reason": None, "stop_sequence": None, "usage": usage}
    return [
        {"type": "message_start", "message": message},
        {"type": "content_block_start", "index": 0, "content_block": block},
        {"type": "content_block_delta", "index": 0, "delta": delta},
        {"type": "content_block_stop", "index": 0},
        {"type": "message_delta", "delta": {"stop_reason": stop, "stop_sequence": None},
         "usage": {"output_tokens": output}},
        {"type": "message_stop"},
    ]


def turns_so_far(body: dict) -> int:
    """Assistant replies already in the conversation. Pi 1.7 also sends empty system-role messages."""
    return sum(message.get("role") == "assistant" for message in body.get("messages") or [])


LIMITED = {"type": "error", "error": {"type": "rate_limit_error", "message":
           "This request would exceed your account's rate limit. Please try again in 1 minute."}}


class Stub(http.server.ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, capture: Path, mode: str, port: int = 0) -> None:
        self.capture, self.mode = capture, mode
        self.counter, self.lock = itertools.count(1), threading.Lock()
        capture.mkdir(parents=True, exist_ok=True)
        super().__init__(("0.0.0.0", port), Handler)

    def save(self, record: dict) -> None:
        with self.lock:
            number = next(self.counter)
        (self.capture / f"{number:04d}.json").write_text(json.dumps(record, indent=2), encoding="utf-8")

    def start(self) -> threading.Thread:
        thread = threading.Thread(target=self.serve_forever, daemon=True)
        thread.start()
        return thread


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"  # the reply ends when the connection closes
    server: Stub

    def log_message(self, format: str, *args) -> None:
        pass

    def read_body(self) -> bytes:
        if self.headers.get("Transfer-Encoding", "").lower() == "chunked":
            chunks = []
            while size := int(self.rfile.readline().split(b";")[0].strip() or b"0", 16):
                chunks.append(self.rfile.read(size))
                self.rfile.readline()
            self.rfile.readline()
            return b"".join(chunks)
        return self.rfile.read(int(self.headers.get("Content-Length") or 0))

    def record(self, body: object, reply: str) -> None:
        headers = {key.lower(): value for key, value in self.headers.items()}
        auth = {}
        if "authorization" in headers:
            scheme, _, secret = headers.pop("authorization").partition(" ")
            auth = {"scheme": scheme, "oauth": "sk-ant-oat" in secret, "sha256": fingerprint(secret)}
        if "x-api-key" in headers:
            headers["x-api-key"] = f"<redacted sha256={fingerprint(headers['x-api-key'])}>"
        self.server.save({"method": self.command, "path": self.path, "headers": headers, "auth": auth,
                          "body": body, "reply": reply})

    def do_GET(self) -> None:
        self.record(None, "404")
        self.send_error(404)

    def do_POST(self) -> None:
        raw = self.read_body()
        try:
            body = json.loads(raw)
        except ValueError:
            body = raw.decode("utf-8", "replace")
        if not self.path.startswith("/v1/messages") or self.path.startswith("/v1/messages/") or not isinstance(body, dict):
            self.record(body, "404")
            self.send_error(404)
            return
        if self.server.mode == "limit":
            self.record(body, "429")
            data = json.dumps(LIMITED).encode()
            self.send_response(429)
            self.send_header("Content-Type", "application/json")
            self.send_header("retry-after", "1")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        model = body.get("model", "")
        tools = {tool.get("name", "").lower(): tool["name"] for tool in body.get("tools") or []}
        turn = turns_so_far(body)
        if self.server.mode == "agent" and turn == 0 and ("bash" in tools or "codemode" in tools):
            reply = "tool_use"
            # Codemode first, so an arm that has it shows that its scripts reach the task's MCP servers.
            if "codemode" in tools:
                name, probe = tools["codemode"], {"code": CODEMODE_PROBE}
            else:
                name, probe = tools["bash"], {"command": PROBE}
            events = reply_events(model, 0, {"type": "tool_use", "id": "toolu_stub0", "name": name, "input": {}},
                                  {"type": "input_json_delta", "partial_json": json.dumps(probe)}, "tool_use")
        else:
            reply = "text"
            events = reply_events(model, turn, {"type": "text", "text": ""},
                                  {"type": "text_delta", "text": "Done."}, "end_turn")
        self.record(body, reply)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        for event in events:
            self.wfile.write(sse(event))
            self.wfile.flush()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--capture", type=Path, required=True)
    parser.add_argument("--mode", choices=["agent", "judge", "limit"], default="agent")
    args = parser.parse_args()
    stub = Stub(args.capture, args.mode, args.port)
    print(f"stub on :{stub.server_address[1]}, saving to {args.capture}", flush=True)
    stub.serve_forever()


if __name__ == "__main__":
    main()
