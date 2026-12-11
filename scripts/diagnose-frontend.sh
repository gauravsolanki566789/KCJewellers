#!/bin/bash
# Quick 502 diagnosis on VPS — safe to run anytime.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "=== KC frontend diagnose ==="
echo "BUILD_ID live:    $(test -f client/.next/BUILD_ID && cat client/.next/BUILD_ID || echo MISSING)"
echo "BUILD_ID staging: $(test -f client/.next-staging/BUILD_ID && cat client/.next-staging/BUILD_ID || echo none)"
echo "geist installed:  $(test -d client/node_modules/geist && echo yes || echo NO)"
if [ -n "${KC_NEXT_DIST_DIR:-}" ]; then
  echo "⚠️  KC_NEXT_DIST_DIR=$KC_NEXT_DIST_DIR (shell) — unset before next start"
fi
echo "PM2 KC_NEXT_DIST_DIR: $(pm2 env kc-frontend 2>/dev/null | grep KC_NEXT_DIST || echo '(not set)')"
echo ""

echo "Listening ports:"
ss -tlnp 2>/dev/null | grep -E ':3001|:4000' || echo "(none)"
echo ""

echo "HTTP probes:"
curl -s -o /dev/null -w "  127.0.0.1:3001 → %{http_code}\n" http://127.0.0.1:3001/ || echo "  127.0.0.1:3001 → failed"
curl -s -o /dev/null -w "  127.0.0.1:4000/api/health → %{http_code}\n" http://127.0.0.1:4000/api/health || echo "  api health → failed"
echo ""

if command -v pm2 >/dev/null 2>&1; then
  pm2 list
  echo ""
  echo "--- kc-frontend logs (last 25 lines) ---"
  pm2 logs kc-frontend --lines 25 --nostream 2>&1 || true
fi

echo ""
echo "Fix: git pull && bash scripts/pm2-apply-kcjewellers.sh"
echo "     or: bash scripts/rebuild-frontend.sh"