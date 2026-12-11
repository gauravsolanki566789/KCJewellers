#!/bin/bash
# Emergency: kc-frontend not listening on 127.0.0.1:3001 (nginx 502).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
chmod +x scripts/start-kc-frontend.sh scripts/pm2-apply-frontend.sh 2>/dev/null || true

for f in client/.env client/.env.production client/.env.local; do
  if [ -f "$f" ]; then
    sed -i '/^KC_NEXT_DIST_DIR=/d' "$f" 2>/dev/null || true
  fi
done

if [ ! -f client/.next/BUILD_ID ]; then
  echo "❌ Missing client/.next/BUILD_ID — run: bash scripts/rebuild-frontend.sh" >&2
  exit 1
fi

echo "Re-applying kc-frontend (KC_FRONTEND_PORT=3001 — not API PORT 4000)…"
bash scripts/pm2-apply-frontend.sh
pm2 save 2>/dev/null || true
sleep 8
node scripts/ensure-frontend-after-deploy.js