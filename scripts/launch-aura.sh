#!/usr/bin/env bash
set -euo pipefail
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"

# Launch Aura Island completely detached so closing terminals/IDEs never closes the island
nohup "$PROJECT_DIR/node_modules/.bin/electron" --ozone-platform=x11 "$PROJECT_DIR" >/tmp/aura-island.log 2>&1 </dev/null &
disown
