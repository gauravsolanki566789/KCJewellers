#!/bin/bash
# Re-register kc-frontend only (keeps kc-backend running).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export KC_REPO_ROOT="$ROOT"
chmod +x scripts/start-kc-frontend.sh

pm2 delete kc-frontend 2>/dev/null || true
unset KC_NEXT_DIST_DIR KC_NEXT_BUILD_STAGING PORT
export KC_FRONTEND_PORT=3001
pm2 start ecosystem.kcjewellers.config.cjs --only kc-frontend --update-env
pm2 save 2>/dev/null || true
echo "✓ kc-frontend started (scripts/start-kc-frontend.sh → 127.0.0.1:3001)"