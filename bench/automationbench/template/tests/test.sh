#!/bin/bash
# Fetch the final app state from the zapier service and grade it there with upstream's assertion code.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
out=/logs/verifier
api=http://zapier:8000/_ops
auth="Authorization: Bearer {{token}}"
mkdir -p "$out"

curl -fsS -H "$auth" "$api/state" -o "$out/final_state.json"
curl -fsS -H "$auth" -H "Content-Type: application/json" --data-binary "@$here/assertions.json" \
  "$api/check?detail=1" -o "$out/assertion_results.json"
curl -fsS -H "$auth" -H "Content-Type: application/json" --data-binary "@$here/assertions.json" \
  "$api/check" -o "$out/reward.json"
sed -n 's/.*"reward":\([0-9.]*\).*/\1/p' "$out/reward.json" > "$out/reward.txt"
cat "$out/reward.json"
