#!/bin/bash
# Run on the VPS when catalog shows CORS / socket 502 and curl :4000 fails.
# Usage: cd /var/www/kcjewellers && bash scripts/vps-recover-backend.sh

set -e
cd "$(dirname "$0")/.."

echo "=== PM2 status ==="
pm2 status || true

echo ""
echo "=== Last backend errors ==="
pm2 logs kc-backend --err --lines 40 --nostream || true

echo ""
echo "=== PORT / listen check ==="
ss -lntp | grep -E ':4000|:3000|:3001' || netstat -lntp 2>/dev/null | grep -E ':4000|:3000|:3001' || true

echo ""
echo "=== .env PORT (should be 4000) ==="
grep -E '^(PORT|NODE_ENV|CLIENT_URL|CORS_ORIGINS|COOKIE_DOMAIN|API_PUBLIC_URL|API_PROXY_TARGET)=' .env 2>/dev/null || true

echo ""
echo "=== Syntax check server.js ==="
node --check server.js

echo ""
echo "=== Restart backend with updated env ==="
pm2 restart kc-backend --update-env
sleep 3
pm2 status

echo ""
echo "=== Health ==="
if curl -fsS --max-time 5 http://127.0.0.1:4000/health; then
  echo ""
  echo "✅ Backend is up on :4000"
else
  echo ""
  echo "❌ Still down. Full error log:"
  pm2 logs kc-backend --err --lines 80 --nostream || true
  echo ""
  echo "Try manually:"
  echo "  cd /var/www/kcjewellers && node server.js"
  exit 1
fi
