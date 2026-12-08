#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
N=${1:-50}
ID="micro-$(date +%s)"
"$ROOT/network/fabric/cli.sh" user1 invoke "{\"Args\":[\"CreateAsset\",\"$ID\",\"microbenchmark\"]}" >/dev/null 2>&1
OUT="$ROOT/bench/results/micro-read.jsonl"
: >"$OUT"
(cd "$ROOT/bench" && npx tsx src/micro-read-gateway.ts "$ID" "$N") | tee -a "$OUT"
(cd "$ROOT/bridge" && npx tsx scripts/micro-read-cacti.ts "$ID" "$N" 2>/dev/null | grep '^{') | tee -a "$OUT"
