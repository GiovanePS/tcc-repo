#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"
docker compose down
docker run --rm -v "$DIR:/w" alpine rm -rf /w/data
