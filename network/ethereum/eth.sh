#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT/bench" && exec npx --no tsx src/eth-cli.ts "$@"
