#!/bin/bash
# Rebuild Next.js on VPS when pm2 shows "Could not find a production build" or nginx 502.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

chmod +x scripts/start-kc-frontend.sh scripts/pm2-apply-kcjewellers.sh 2>/dev/null || true

rm -f client/.deploy-frontend-unhealthy 2>/dev/null || true

export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=1536}"

if command -v pm2 >/dev/null 2>&1 && pm2 describe kc-backend >/dev/null 2>&1; then
  pid=$(pm2 pid kc-backend 2>/dev/null || true)
  if [ -z "$pid" ] || [ "$pid" = "0" ]; then
    pm2 start kc-backend 2>/dev/null || true
    sleep 2
  fi
fi

cd client
if [ ! -d node_modules ]; then
  echo "📦 npm ci (client)…"
  npm ci --prefer-offline --no-audit --no-fund
elif grep -q '"geist"' package.json 2>/dev/null && [ ! -d node_modules/geist ]; then
  echo "📦 npm ci (geist / lockfile out of sync)…"
  npm ci --prefer-offline --no-audit --no-fund
fi
echo "🔨 npm run build → .next-staging (live site stays up until swap)…"
export KC_NEXT_BUILD_STAGING=1
export KC_NEXT_DIST_DIR=".next-staging"
mkdir -p .next-staging
date -Iseconds >.next-staging/BUILD_IN_PROGRESS
if ! npm run build; then
  rm -f .next-staging/BUILD_IN_PROGRESS
  exit 1
fi
rm -f .next-staging/BUILD_IN_PROGRESS
cd "$ROOT"
unset KC_NEXT_BUILD_STAGING KC_NEXT_DIST_DIR
for f in client/.env client/.env.production client/.env.local; do
  if [ -f "$f" ]; then
    sed -i '/^KC_NEXT_DIST_DIR=/d' "$f" 2>/dev/null || true
  fi
done

if [ ! -f client/.next-staging/BUILD_ID ]; then
  echo "❌ Build finished but client/.next-staging/BUILD_ID missing — build failed."
  exit 1
fi

FP=$(node scripts/client-deploy-fingerprint.js print)
printf '%s\n' "$FP" > client/.next-staging/DEPLOY_FINGERPRINT
node scripts/swap-client-next-build.js

echo "▶️  Applying PM2 frontend (direct next start, not npm wrapper)…"
bash scripts/pm2-apply-frontend.sh
pm2 save 2>/dev/null || true
node scripts/ensure-frontend-after-deploy.js
echo "✅ Frontend rebuild complete."