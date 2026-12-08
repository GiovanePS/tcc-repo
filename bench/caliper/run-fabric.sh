#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"
if [ ! -f node_modules/.tcc-bound ]; then
  echo "==> Instalando o Caliper em $(basename "$DIR")/ (só na primeira vez)" >&2
  npm ci --no-audit --no-fund --loglevel=error >&2
  npx caliper bind --caliper-bind-sut fabric:2.5 >&2
  touch node_modules/.tcc-bound
fi
RATES=${1:-"10 25 50"}
TXS=${2:-500}
RUN_ID=$(date +%s)
ORG1=../../network/fabric/fabric-samples/test-network/organizations/peerOrganizations/org1.example.com
KEY=$(ls "$ORG1/users/User1@org1.example.com/msp/keystore/")
sed "s/KEYFILE/$KEY/" networks/fabric-network.yaml > networks/fabric-network.generated.yaml

{
  echo "test:"
  echo "  name: tcc-fabric-baseline"
  echo "  workers: { number: 2 }"
  echo "  rounds:"
  for r in $RATES; do
    for fn in create lock; do
      cat <<ROUND
    - label: ${fn}-asset-${r}tps
      txNumber: $TXS
      rateControl: { type: fixed-rate, opts: { tps: $r } }
      workload:
        module: workloads/${fn}-asset.js
        arguments: { runId: "${RUN_ID}-${r}", ethRecipient: "0x90F79bf6EB2c4f870365E785982E1f101E93b906" }
ROUND
    done
  done
} > benchmarks/fabric-generated.yaml

mkdir -p ../results
npx caliper launch manager \
  --caliper-workspace ./ \
  --caliper-networkconfig networks/fabric-network.generated.yaml \
  --caliper-benchconfig benchmarks/fabric-generated.yaml \
  --caliper-flow-only-test \
  --caliper-report-path "../results/caliper-fabric-${RUN_ID}.html"
