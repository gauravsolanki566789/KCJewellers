#!/bin/bash
# Emergency: nginx 502 — start Next on 127.0.0.1:3001 with existing client/.next build.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if [ ! -f client/.next/BUILD_ID ]; then
  echo "❌ Missing client/.next/BUILD_ID — run: bash scripts/rebuild-frontend.sh" >&2
  exit 1
fi

for f in client/.env client/.env.production client/.env.local; do
  if [ -f "$f" ]; then
    sed -i '/^KC_NEXT_DIST_DIR=/d' "$f" 2>/dev/null || true
  fi
done

echo "Applying PM2 kc-frontend (direct next start)…"
bash scripts/pm2-apply-frontend.sh
pm2 save 2>/dev/null || true
sleep 5
node scripts/ensure-frontend-after-deploy.js