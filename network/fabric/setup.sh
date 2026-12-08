#!/usr/bin/env bash
set -euo pipefail
FABRIC_VERSION=2.5.16
CA_VERSION=1.5.22
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"
if [ ! -d fabric-samples ]; then
  curl -sSLO https://raw.githubusercontent.com/hyperledger/fabric/main/scripts/install-fabric.sh
  chmod +x install-fabric.sh
  ./install-fabric.sh --fabric-version "$FABRIC_VERSION" --ca-version "$CA_VERSION" samples binary docker
  rm -f install-fabric.sh
fi
fabric-samples/bin/peer version | head -3
