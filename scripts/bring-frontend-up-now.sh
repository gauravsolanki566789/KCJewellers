#!/bin/bash
# Fast recovery when client/.next/BUILD_ID exists — no rebuild (use when nginx 502, build OK).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
sed -i '/^KC_NEXT_DIST_DIR=/d' client/.env client/.env.production client/.env.local 2>/dev/null || true
bash scripts/pm2-apply-frontend.sh
echo "Waiting for Next to listen (up to 3 min)…"
node scripts/ensure-frontend-after-deploy.js