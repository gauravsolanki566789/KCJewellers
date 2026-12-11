#!/bin/bash
# Production Next.js entry (PM2). Binds 127.0.0.1:3001 for nginx.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CLIENT="$ROOT/client"

if [ ! -f "$CLIENT/.next/BUILD_ID" ]; then
  echo "FATAL: missing $CLIENT/.next/BUILD_ID — run: bash scripts/rebuild-frontend.sh" >&2
  exit 1
fi

cd "$CLIENT"

# Root .env on VPS (client/.env may be absent); Next also baked public vars at build time.
if [ -f "$ROOT/.env" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line//$'\r'/}"
    case "$line" in
      ''|'#'*) continue ;;
      NEXT_PUBLIC_*|NODE_ENV=*|PORT=*)
        export "$line"
        ;;
    esac
  done <"$ROOT/.env"
fi

export NODE_ENV=production
export PORT="${PORT:-3001}"
# Build uses KC_NEXT_DIST_DIR=.next-staging — must NOT leak into `next start` (looks for wrong folder → 502).
unset KC_NEXT_DIST_DIR
# Avoid Next binding to a hostname that is not a listen address on the VPS.
unset HOSTNAME

exec node --max-old-space-size=512 ./node_modules/next/dist/bin/next start -H 127.0.0.1 -p "$PORT"