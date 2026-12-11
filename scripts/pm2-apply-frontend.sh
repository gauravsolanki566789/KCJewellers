#!/bin/bash
# Re-register kc-frontend only (direct `next start` via ecosystem — keeps kc-backend up).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export KC_REPO_ROOT="$ROOT"

CLIENT="$ROOT/client"

if [ ! -f "$CLIENT/.next/BUILD_ID" ]; then
  echo "❌ Missing $CLIENT/.next/BUILD_ID — run: bash scripts/rebuild-frontend.sh" >&2
  exit 1
fi
if [ ! -f "$CLIENT/node_modules/next/dist/bin/next" ]; then
  echo "❌ Missing Next — run: cd client && npm ci" >&2
  exit 1
fi

for f in "$CLIENT/.env" "$CLIENT/.env.production" "$CLIENT/.env.local"; do
  if [ -f "$f" ]; then
    sed -i '/^KC_NEXT_DIST_DIR=/d' "$f" 2>/dev/null || true
  fi
done

chmod +x scripts/start-kc-frontend.sh 2>/dev/null || true
pm2 delete kc-frontend 2>/dev/null || true
unset KC_NEXT_DIST_DIR KC_NEXT_BUILD_STAGING

pm2 start ecosystem.kcjewellers.config.cjs --only kc-frontend --update-env
pm2 save 2>/dev/null || true
echo "✓ kc-frontend started (next start → 127.0.0.1:3001)"