#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PERIODS=${PERIODS:-"2 12"}
FABRIC_RATES=${FABRIC_RATES:-"1 5 10 20 50 100"}
FABRIC_TXS=${FABRIC_TXS:-200}
ETH_RATES=${ETH_RATES:-"1 5 10 20"}
ETH_TXS=${ETH_TXS:-200}
E2E_RATES=${E2E_RATES:-"1,5,10,20"}
E2E_N=${E2E_N:-100}
SKIP_BASELINES=${SKIP_BASELINES:-0}
LABEL_SUFFIX=${LABEL_SUFFIX:-}
export ETH_CONNECTOR_TRANSPORT=${ETH_CONNECTOR_TRANSPORT:-ws}
LOG="$ROOT/bench/results/experiments-$(date +%Y%m%d-%H%M%S).log"
mkdir -p "$ROOT/bench/results"
exec > >(tee -a "$LOG") 2>&1

for P in $PERIODS; do
  echo "################ período de bloco Ethereum = ${P}s ################"
  if [ "$SKIP_BASELINES" != 1 ]; then
  DEV_PERIOD=$P "$ROOT/scripts/reset-all.sh"

  "$ROOT/bridge/bridge.sh" stop
  if [ "$P" = "$(echo $PERIODS | awk '{print $1}')" ]; then
    echo "==> Caliper Fabric (independe do período do Ethereum)"
    "$ROOT/bench/caliper/run-fabric.sh" "$FABRIC_RATES" "$FABRIC_TXS" | grep -aE "^\| " || true
  fi
  echo "==> Caliper Ethereum (${P}s)"
  for attempt in 1 2; do
    if timeout 1800 "$ROOT/bench/caliper-eth/run-eth.sh" "$ETH_RATES" "$ETH_TXS" | grep -aE "^\| "; then break; fi
    echo "   Caliper Ethereum não concluiu (tentativa $attempt)"
    pkill -f "launch worker" || true
  done
  fi

  DEV_PERIOD=$P "$ROOT/scripts/reset-all.sh"
  echo "==> Ponte ponta-a-ponta (${P}s, transporte Ethereum: $ETH_CONNECTOR_TRANSPORT)"
  (cd "$ROOT/bench" && npx tsx src/load.ts "$E2E_RATES" "$E2E_N" "period${P}s${LABEL_SUFFIX}")
done
echo "Log completo em $LOG"
