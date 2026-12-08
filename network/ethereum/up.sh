#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"
source accounts.env
docker compose up -d
until docker exec geth-dev geth attach --exec 'eth.blockNumber' /data/geth.ipc >/dev/null 2>&1; do sleep 1; done
for addr in "$ADMIN_ADDRESS" "$BRIDGE_ADDRESS" "$USER1_ADDRESS" "$USER2_ADDRESS"; do
  docker exec geth-dev geth attach --exec \
    "eth.sendTransaction({from: eth.accounts[0], to: '$addr', value: web3.toWei(1000, 'ether')})" /data/geth.ipc >/dev/null
done
sleep "${DEV_PERIOD:-2}"; sleep 1
docker exec geth-dev geth attach --exec \
  "['$ADMIN_ADDRESS','$BRIDGE_ADDRESS','$USER1_ADDRESS','$USER2_ADDRESS'].map(function(a){return a + ' ' + web3.fromWei(eth.getBalance(a), 'ether')})" /data/geth.ipc
