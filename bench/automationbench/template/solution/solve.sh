#!/bin/bash
# Replay the reference tool calls over MCP (streamable HTTP); stop at the first tool error.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
url=http://zapier:8000/mcp
headers="$(mktemp)"
session=()

post() {
  curl -fsS -X POST "$url" -D "$headers" "${session[@]}" \
    -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
    -H "MCP-Protocol-Version: 2025-06-18" --data-binary "$1" | tr -d '\r'
}

post '{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"solve","version":"1"}}}' >/dev/null
session=(-H "Mcp-Session-Id: $(tr -d '\r' < "$headers" | sed -n 's/^[Mm]cp-[Ss]ession-[Ii]d: *//p')")
post '{"jsonrpc":"2.0","method":"notifications/initialized"}' >/dev/null

while IFS= read -r request; do
  reply="$(post "$request" | sed -n 's/^data: //p')"
  echo "$reply"
  if [[ "$reply" != *'"result"'* || "$reply" == *'"isError":true'* ]]; then
    echo "tool call failed: $request" >&2
    exit 1
  fi
done < "$here/calls.jsonl"
