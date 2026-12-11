#!/bin/bash
# Use when deploy aborted after a successful compile (e.g. old deploy.sh still running in memory).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CLIENT="$ROOT/client"
cd "$ROOT"

rm -f client/.deploy-client-build-in-progress client/.deploy-frontend-unhealthy 2>/dev/null || true
sed -i '/^KC_NEXT_DIST_DIR=/d' client/.env client/.env.production client/.env.local 2>/dev/null || true

pick_build() {
  for candidate in "$CLIENT/.next/BUILD_ID" "$CLIENT/.next-staging/BUILD_ID" "$CLIENT/.next-prev-deploy/BUILD_ID"; do
    if [ -f "$candidate" ]; then
      dirname "$(dirname "$candidate")"
      return 0
    fi
  done
  return 1
}

if [ ! -f "$CLIENT/.next/BUILD_ID" ]; then
  if [ -f "$CLIENT/.next-staging/BUILD_ID" ]; then
    echo "   Promoting client/.next-staging → client/.next…"
    rm -rf "$CLIENT/.next"
    cp -a "$CLIENT/.next-staging" "$CLIENT/.next"
  elif [ -f "$CLIENT/.next-prev-deploy/BUILD_ID" ]; then
    echo "   Restoring client/.next-prev-deploy → client/.next…"
    rm -rf "$CLIENT/.next"
    mv "$CLIENT/.next-prev-deploy" "$CLIENT/.next"
  fi
fi

if [ ! -f "$CLIENT/.next/BUILD_ID" ]; then
  echo "❌ No usable Next build found — run: bash scripts/rebuild-frontend.sh" >&2
  exit 1
fi

node scripts/client-deploy-fingerprint.js write 2>/dev/null || true
bash scripts/bring-frontend-up-now.sh