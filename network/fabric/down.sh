#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
export PATH="$DIR/fabric-samples/bin:$PATH"
cd "$DIR/fabric-samples/test-network"
./network.sh down
