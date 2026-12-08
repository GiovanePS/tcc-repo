#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"
if [ ! -f node_modules/.tcc-bound ]; then
  echo "==> Instalando o Caliper em $(basename "$DIR")/ (só na primeira vez)" >&2
  npm ci --no-audit --no-fund --loglevel=error >&2
  npx caliper bind --caliper-bind-sut ethereum:1.3 >&2
  touch node_modules/.tcc-bound
fi
source ../../network/ethereum/accounts.env
RATES=${1:-"5 10 20"}
TXS=${2:-200}
RUN_ID=$(date +%s)

node make-contract.mjs "$ADMIN_ADDRESS" "$USER2_ADDRESS"
cat > networks/eth-network.generated.json <<JSON
{
  "caliper": { "blockchain": "ethereum" },
  "ethereum": {
    "url": "ws://127.0.0.1:8546",
    "contractDeployerAddress": "$ADMIN_ADDRESS",
    "contractDeployerAddressPrivateKey": "$ADMIN_KEY",
    "fromAddress": "$USER2_ADDRESS",
    "fromAddressPrivateKey": "$USER2_KEY",
    "transactionConfirmationBlocks": 1,
    "gasPrice": 2000000000,
    "contracts": {
      "bridged": { "path": "contracts/BridgedAsset.caliper.json", "gas": { "mint": 300000 } }
    }
  }
}
JSON

{
  echo "test:"
  echo "  name: tcc-ethereum-baseline"
  echo "  workers: { number: 1 }"
  echo "  rounds:"
  for r in $RATES; do
    cat <<ROUND
    - label: mint-${r}tps
      txNumber: $TXS
      rateControl: { type: fixed-rate, opts: { tps: $r } }
      workload:
        module: workloads/mint.js
        arguments: { runId: "${RUN_ID}-${r}", recipient: "$USER1_ADDRESS" }
ROUND
  done
} > benchmarks/eth-generated.yaml

mkdir -p ../results
LOG="../results/caliper-eth-${RUN_ID}.log"
status=0
npx caliper launch manager \
  --caliper-workspace ./ \
  --caliper-networkconfig networks/eth-network.generated.json \
  --caliper-benchconfig benchmarks/eth-generated.yaml \
  --caliper-flow-skip-end \
  --caliper-report-path "../results/caliper-eth-${RUN_ID}.html" >"$LOG" 2>&1 || status=$?
pkill -f "caliper-eth/node_modules/.bin/caliper launch worker" || true
cat "$LOG"
exit $status
