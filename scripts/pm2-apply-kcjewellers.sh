#!/bin/bash
# Re-register PM2 apps from repo config (fixes legacy `npm` wrapper crash loops).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

export KC_REPO_ROOT="$ROOT"

if ! command -v pm2 >/dev/null 2>&1; then
  echo "pm2 not found" >&2
  exit 1
fi

pm2 delete kc-backend 2>/dev/null || true
pm2 delete kc-frontend 2>/dev/null || true
pm2 start ecosystem.kcjewellers.config.cjs
pm2 save
echo "✓ PM2 apps started from ecosystem.kcjewellers.config.cjs"
node scripts/ensure-frontend-after-deploy.js