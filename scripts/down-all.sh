#!/usr/bin/env bash
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

echo "==> Ponte"
"$ROOT/bridge/bridge.sh" stop
echo "==> Fabric"
"$ROOT/network/fabric/down.sh" >"$ROOT/network/fabric/down.log" 2>&1 || echo "network.sh down falhou; ver network/fabric/down.log"
echo "==> Geth"
"$ROOT/network/ethereum/down.sh" >/dev/null 2>&1 || echo "down do Geth falhou (já estava parado?)"

echo "==> Limpeza de sobras"
names='^(peer0\.org[12]\.example\.com|orderer\.example\.com|ca_org[12]|ca_orderer|cli|geth-dev|dev-peer.*)$'
leftovers=$(docker ps -a --format '{{.Names}}' | grep -E "$names" || true)
[ -n "$leftovers" ] && docker rm -f $leftovers >/dev/null
images=$(docker images -q --filter reference='dev-peer*')
[ -n "$images" ] && docker rmi -f $images >/dev/null
volumes=$(docker volume ls -q | grep -E '^(docker|compose)_(orderer\.example\.com|peer0\.org[12]\.example\.com)$' || true)
[ -n "$volumes" ] && docker volume rm $volumes >/dev/null
for net in fabric_test ethereum_default; do docker network rm "$net" >/dev/null 2>&1 || true; done

echo "ambiente derrubado"
