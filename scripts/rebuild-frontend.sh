#!/bin/bash
# Rebuild Next.js on VPS when pm2 shows missing BUILD_ID or nginx 502.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

chmod +x scripts/start-kc-frontend.sh scripts/pm2-apply-frontend.sh 2>/dev/null || true
rm -f client/.deploy-frontend-unhealthy 2>/dev/null || true

export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=1536}"
export NEXT_TELEMETRY_DISABLED=1

for f in client/.env client/.env.production client/.env.local; do
  if [ -f "$f" ]; then
    sed -i '/^KC_NEXT_DIST_DIR=/d' "$f" 2>/dev/null || true
  fi
done

if command -v pm2 >/dev/null 2>&1 && pm2 describe kc-backend >/dev/null 2>&1; then
  pid=$(pm2 pid kc-backend 2>/dev/null || true)
  if [ -z "$pid" ] || [ "$pid" = "0" ]; then
    pm2 start kc-backend 2>/dev/null || true
    sleep 2
  fi
fi

echo "⏸️  Stopping kc-frontend (frees RAM for build on 2GB VPS)…"
pm2 stop kc-frontend 2>/dev/null || true

cd client
if [ ! -d node_modules ]; then
  echo "📦 npm ci (client)…"
  npm ci --prefer-offline --no-audit --no-fund
elif grep -q '"geist"' package.json 2>/dev/null && [ ! -d node_modules/geist ]; then
  echo "📦 npm ci (geist / lockfile out of sync)…"
  npm ci --prefer-offline --no-audit --no-fund
fi

unset KC_NEXT_DIST_DIR KC_NEXT_BUILD_STAGING
echo "🔨 npm run build → client/.next …"
date -Iseconds >.next/BUILD_IN_PROGRESS
if ! npm run build; then
  rm -f .next/BUILD_IN_PROGRESS
  cd "$ROOT"
  if [ -f client/.next/BUILD_ID ]; then
    echo "⚠️  Build failed but previous client/.next/BUILD_ID exists — starting frontend…"
    bash scripts/pm2-apply-frontend.sh || true
  fi
  exit 1
fi
rm -f .next/BUILD_IN_PROGRESS

if [ ! -f .next/BUILD_ID ]; then
  echo "❌ Build finished but client/.next/BUILD_ID missing." >&2
  exit 1
fi

FP=$(node "$ROOT/scripts/client-deploy-fingerprint.js" print)
printf '%s\n' "$FP" > .next/DEPLOY_FINGERPRINT
cd "$ROOT"
node scripts/client-deploy-fingerprint.js write 2>/dev/null || true

echo "▶️  Starting kc-frontend on 127.0.0.1:3001…"
bash scripts/pm2-apply-frontend.sh
pm2 save 2>/dev/null || true
node scripts/ensure-frontend-after-deploy.js
echo "✅ Frontend rebuild complete."