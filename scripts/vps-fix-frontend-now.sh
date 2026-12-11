#!/bin/bash
# Emergency: PM2 stuck looking for .next-staging instead of .next (KC_NEXT_DIST_DIR leak).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
chmod +x scripts/start-kc-frontend.sh scripts/pm2-apply-frontend.sh 2>/dev/null || true

if [ ! -f client/.next/BUILD_ID ]; then
  echo "❌ Missing client/.next/BUILD_ID — run: bash scripts/rebuild-frontend.sh" >&2
  exit 1
fi

echo "Stopping kc-frontend and clearing KC_NEXT_DIST_DIR from PM2 env…"
pm2 delete kc-frontend 2>/dev/null || true
for f in client/.env client/.env.production client/.env.local; do
  if [ -f "$f" ]; then
    sed -i '/^KC_NEXT_DIST_DIR=/d' "$f" 2>/dev/null || true
  fi
done
unset KC_NEXT_DIST_DIR KC_NEXT_BUILD_STAGING
export KC_NEXT_DIST_DIR=
export KC_NEXT_BUILD_STAGING=
export KC_REPO_ROOT="$ROOT"
pm2 start ecosystem.kcjewellers.config.cjs --only kc-frontend --update-env
pm2 save 2>/dev/null || true
sleep 5
node scripts/ensure-frontend-after-deploy.js