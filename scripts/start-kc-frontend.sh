#!/bin/bash
# Production Next.js entry (PM2). Binds 127.0.0.1:3001 for nginx.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CLIENT="$ROOT/client"
FRONTEND_PORT="${KC_FRONTEND_PORT:-3001}"

if [ ! -f "$CLIENT/.next/BUILD_ID" ]; then
  echo "FATAL: missing $CLIENT/.next/BUILD_ID — run: bash scripts/rebuild-frontend.sh" >&2
  exit 1
fi

cd "$CLIENT"

# Root .env on VPS — only public Next vars; never PORT (root PORT=4000 is the API).
if [ -f "$ROOT/.env" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line//$'\r'/}"
    case "$line" in
      ''|'#'*) continue ;;
      NEXT_PUBLIC_*|NODE_ENV=*)
        export "$line"
        ;;
    esac
  done <"$ROOT/.env"
fi

export NODE_ENV=production
export PORT="$FRONTEND_PORT"
unset HOSTNAME KC_NEXT_DIST_DIR KC_NEXT_BUILD_STAGING

exec node --max-old-space-size=640 ./node_modules/next/dist/bin/next start -H 127.0.0.1 -p "$PORT"