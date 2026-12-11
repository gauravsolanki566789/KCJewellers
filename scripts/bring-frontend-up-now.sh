#!/bin/bash
# Quick recovery: .next exists, nginx 502, curl :3001 returns 000.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

sed -i '/^KC_NEXT_DIST_DIR=/d' client/.env client/.env.production client/.env.local 2>/dev/null || true

if [ ! -f client/.next/BUILD_ID ]; then
  echo "❌ No client/.next/BUILD_ID — run: bash scripts/rebuild-frontend.sh" >&2
  exit 1
fi

echo "ℹ️  Root .env PORT=4000 is for Express only; Next is always 127.0.0.1:3001."
bash scripts/pm2-apply-frontend.sh
sleep 12
curl -s -o /dev/null -w "frontend %{http_code}\n" http://127.0.0.1:3001/ || true