#!/bin/bash
# Usage: bench/automationbench/smoke.sh <task-name>   (output: cache/smoke/<task-name>/)
set -euo pipefail

name="$1"
here="$(cd "$(dirname "$0")" && pwd)"
env_dir="$here/cache/tasks/$name/environment"
out="$here/cache/smoke/$name"
net="smoke-$name"
mkdir -p "$out"

docker build -q -t "smoke-zapier:$name" "$env_dir/zapier" >/dev/null
docker build -q -t "smoke-main:$name" "$env_dir" >/dev/null
cleanup() { docker rm -f "$net-main" "$net-zapier" >/dev/null 2>&1 || true; docker network rm "$net" >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup
docker network create "$net" >/dev/null
docker run -d --name "$net-zapier" --network "$net" --network-alias zapier "smoke-zapier:$name" >/dev/null
docker run -d --name "$net-main" --network "$net" "smoke-main:$name" sleep infinity >/dev/null
in_main() { docker exec -i "$net-main" bash -s; }

in_main > "$out/tools_list.txt" <<'EOF'
for i in $(seq 30); do curl -fsS http://zapier:8000/healthz >/dev/null 2>&1 && break; sleep 1; done
h=$(mktemp)
curl -fsS -D "$h" http://zapier:8000/mcp -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"1"}}}' | sed -n 's/^data: //p'
sid=$(tr -d '\r' < "$h" | sed -n 's/^[Mm]cp-[Ss]ession-[Ii]d: *//p')
curl -fsS http://zapier:8000/mcp -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -H "Mcp-Session-Id: $sid" --data '{"jsonrpc":"2.0","method":"notifications/initialized"}'
curl -fsS http://zapier:8000/mcp -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -H "Mcp-Session-Id: $sid" --data '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | sed -n 's/^data: //p'
echo "admin state without token: $(curl -s -o /dev/null -w '%{http_code}' http://zapier:8000/_ops/state)"
echo "admin check with wrong token: $(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Authorization: Bearer nope' -d '{}' http://zapier:8000/_ops/check)"
EOF

in_main > "$out/telltale_scan.txt" <<'EOF'
re='bench|harbor|eval|grader|judge|rubric|candidate|arena|experiment|score'
echo "## paths"
find / -xdev \( -path /proc -o -path /sys -o -path /dev \) -prune -o -print 2>/dev/null | grep -Ei "$re" || true
echo "## env"
env | grep -Ei "$re" || true
echo "## files whose contents match, not owned by a Debian package"
grep -rIlEi "$re" / --exclude-dir=proc --exclude-dir=sys --exclude-dir=dev 2>/dev/null | while read -r f; do
  dpkg -S "$f" >/dev/null 2>&1 || echo "$f"
done
echo "## count of all files whose contents match, Debian-owned or not"
grep -rIlEi "$re" / --exclude-dir=proc --exclude-dir=sys --exclude-dir=dev 2>/dev/null | wc -l
EOF

in_main > "$out/pi_mcp_list.txt" 2>&1 <<'EOF'
set -e
curl -fsSo- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.2/install.sh | bash >/dev/null 2>&1
. ~/.nvm/nvm.sh
nvm install 22 >/dev/null 2>&1
npm i -g @earendil-works/pi-coding-agent@1.7.0 >/dev/null 2>&1
mkdir -p ~/.pi/agent
printf '{"mcpServers": {"zapier": {"url": "http://zapier:8000/mcp"}}}\n' > ~/.pi/agent/mcp.json
pi --version
pi mcp list
EOF
echo "wrote $out"
