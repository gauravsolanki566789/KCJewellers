#!/bin/bash
# Rebuild Next.js on VPS when pm2 shows missing BUILD_ID or nginx 502.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

chmod +x scripts/start-kc-frontend.sh scripts/pm2-apply-frontend.sh 2>/dev/null || true

rm -f client/.deploy-frontend-unhealthy client/.deploy-client-build-in-progress 2>/dev/null || true

export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=1536}"

if command -v pm2 >/dev/null 2>&1 && pm2 describe kc-backend >/dev/null 2>&1; then
  pid=$(pm2 pid kc-backend 2>/dev/null || true)
  if [ -z "$pid" ] || [ "$pid" = "0" ]; then
    pm2 start kc-backend 2>/dev/null || true
    sleep 2
  fi
fi

echo "⏸️  Stopping kc-frontend for rebuild…"
pm2 stop kc-frontend 2>/dev/null || true

cd client
if [ ! -d node_modules ]; then
  echo "📦 npm ci (client)…"
  npm ci --prefer-offline --no-audit --no-fund
elif grep -q '"geist"' package.json 2>/dev/null && [ ! -d node_modules/geist ]; then
  echo "📦 npm ci (geist / lockfile out of sync)…"
  npm ci --prefer-offline --no-audit --no-fund
fi

HAD_PREV=0
if [ -f .next/BUILD_ID ]; then
  rm -rf .next-prev-deploy
  mv .next .next-prev-deploy
  HAD_PREV=1
fi

echo "🔨 npm run build → client/.next…"
export NEXT_TELEMETRY_DISABLED=1
unset KC_NEXT_DIST_DIR KC_NEXT_BUILD_STAGING
for f in .env .env.production .env.local; do
  if [ -f "$f" ]; then
    sed -i '/^KC_NEXT_DIST_DIR=/d' "$f" 2>/dev/null || true
  fi
done
date -Iseconds >.deploy-client-build-in-progress
if ! npm run build; then
  rm -f .deploy-client-build-in-progress
  if [ "$HAD_PREV" = "1" ] && [ -f .next-prev-deploy/BUILD_ID ]; then
    rm -rf .next
    mv .next-prev-deploy .next
  fi
  exit 1
fi
rm -f .deploy-client-build-in-progress
rm -rf .next-prev-deploy

if [ ! -f .next/BUILD_ID ]; then
  echo "❌ Build finished but client/.next/BUILD_ID missing — build failed." >&2
  exit 1
fi

cd "$ROOT"
node scripts/client-deploy-fingerprint.js write

echo "▶️  Applying PM2 frontend…"
bash scripts/pm2-apply-frontend.sh
pm2 save 2>/dev/null || true
node scripts/ensure-frontend-after-deploy.js
echo "✅ Frontend rebuild complete."