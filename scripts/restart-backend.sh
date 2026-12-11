#!/bin/bash
# Apply backend code already on disk without a full client rebuild.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
pm2 restart kc-backend --update-env
sleep 2
curl -fsS --max-time 8 http://127.0.0.1:4000/api/health && echo " ✓ kc-backend OK" || echo " ❌ health check failed"