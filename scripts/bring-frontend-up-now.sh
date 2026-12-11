#!/bin/bash
# Quick recovery when .next exists but nginx shows 502.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
sed -i '/^KC_NEXT_DIST_DIR=/d' client/.env client/.env.production client/.env.local 2>/dev/null || true
bash scripts/vps-fix-frontend-now.sh