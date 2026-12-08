#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export DEV_PERIOD=${DEV_PERIOD:-2}

falta=0
need() { command -v "$1" >/dev/null 2>&1 || { echo "pré-requisito ausente: $1 ($2)"; falta=1; }; }
need docker "Docker com Compose"
need node "Node.js 22 ou superior"
need npm "vem com o Node.js"
need go "Go 1.24 ou superior"
need curl "curl"
if command -v docker >/dev/null 2>&1; then
  docker info >/dev/null 2>&1 || { echo "o Docker está instalado mas não está rodando (ou sem permissão para o usuário atual)"; falta=1; }
  docker compose version >/dev/null 2>&1 || { echo "pré-requisito ausente: plugin docker compose"; falta=1; }
fi
if command -v node >/dev/null 2>&1; then
  v=$(node -p 'process.versions.node.split(".")[0]')
  [ "$v" -ge 22 ] || { echo "Node.js 22 ou superior é necessário (encontrado: $(node -v))"; falta=1; }
fi
if command -v go >/dev/null 2>&1; then
  gv=$(go env GOVERSION | sed 's/^go//'); gmaj=${gv%%.*}; gmin=${gv#*.}; gmin=${gmin%%.*}
  { [ "$gmaj" -gt 1 ] || [ "$gmin" -ge 24 ]; } || { echo "Go 1.24 ou superior é necessário (encontrado: go$gv)"; falta=1; }
fi
[ "$falta" -eq 0 ] || { echo "instale o que falta (ver README) e rode de novo"; exit 1; }

for d in contracts bridge bench; do
  if [ ! -d "$ROOT/$d/node_modules" ]; then
    echo "==> Instalando dependências de $d/"
    (cd "$ROOT/$d" && npm ci --no-audit --no-fund --loglevel=error)
  fi
done

"$ROOT/bridge/bridge.sh" reset
"$ROOT/network/fabric/down.sh" >/dev/null 2>&1 || true
"$ROOT/network/ethereum/down.sh" >/dev/null 2>&1 || true

echo "==> Fabric"
"$ROOT/network/fabric/up.sh" >"$ROOT/network/fabric/up.log" 2>&1 || { tail -20 "$ROOT/network/fabric/up.log"; exit 1; }
echo "==> Geth --dev (bloco a cada ${DEV_PERIOD}s)"
"$ROOT/network/ethereum/up.sh" | tail -1
echo "==> Contrato"
(cd "$ROOT/contracts" && npx --no hardhat run scripts/deploy.ts --network gethdev | tail -1)
echo "==> Ponte"
"$ROOT/bridge/bridge.sh" start
