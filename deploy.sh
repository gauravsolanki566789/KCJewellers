#!/bin/bash
#
# VPS deploy: git pull → migrate → (optional) client build → PM2 restart
# Faster path when only server.js / services change (skips Next build + keeps storefront up).
#
# Optional env (on the server):
#   KC_FORCE_CLIENT_BUILD=1  — always rebuild client (same as old deploy.sh behaviour)
#   KC_FORCE_CLIENT_CLEAN=1  — always rm -rf client/.next before build
#   KC_DEPLOY_BRANCH=master    — branch to track (default: master)

set -e

REPO_ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$REPO_ROOT"

DEPLOY_BRANCH="${KC_DEPLOY_BRANCH:-master}"
START_TS=$(date +%s)

step_time() {
  local now end elapsed
  now=$(date +%s)
  elapsed=$((now - START_TS))
  printf '   (%ss elapsed)\n' "$elapsed"
}

has_next_prod_build() {
  [ -f client/.next/BUILD_ID ]
}

echo "Starting deployment process…"
echo "   branch: origin/${DEPLOY_BRANCH}"
echo "   (fetch + reset --hard — do not git pull manually on the server)"

PREV_REF=""
if git rev-parse --verify HEAD >/dev/null 2>&1; then
  PREV_REF=$(git rev-parse HEAD)
fi

echo ""
echo "1/5: Fetching and resetting git…"
git fetch origin "${DEPLOY_BRANCH}"
git reset --hard "origin/${DEPLOY_BRANCH}"
NEW_REF=$(git rev-parse HEAD)

# Bash keeps the old deploy.sh in memory after reset — must re-exec or staging/PORT fixes never run.
if [ "${KC_DEPLOY_REEXEC:-}" != "1" ] && [ -n "$PREV_REF" ] && [ "$PREV_REF" != "$NEW_REF" ]; then
  echo "   Git updated — re-running deploy with new deploy.sh from disk…"
  exec env KC_DEPLOY_REEXEC=1 KC_DEPLOY_FROM_REF="$PREV_REF" "$REPO_ROOT/deploy.sh" "$@"
fi
step_time

echo ""
echo "1b/5: Backend syntax check (fail fast before build)…"
node scripts/verify-backend-syntax.js
step_time

CHANGED=""
if [ -n "${KC_DEPLOY_FROM_REF:-}" ]; then
  CHANGED=$(git diff --name-only "$KC_DEPLOY_FROM_REF" "$NEW_REF" || true)
  echo "   Changed since prior deploy: ${KC_DEPLOY_FROM_REF:0:8} → ${NEW_REF:0:8}"
elif [ -n "$PREV_REF" ] && [ "$PREV_REF" != "$NEW_REF" ]; then
  CHANGED=$(git diff --name-only "$PREV_REF" "$NEW_REF" || true)
fi

CLIENT_BUILD=1
CLIENT_INSTALL=0
CLIENT_CLEAN=0
BACKEND_TOUCHED=1

if [ "${KC_FORCE_CLIENT_BUILD:-}" = "1" ] || [ "${KC_FORCE_CLIENT_BUILD:-}" = "true" ]; then
  CLIENT_BUILD=1
  CLIENT_INSTALL=1
  CLIENT_CLEAN=1
elif [ -z "$CHANGED" ]; then
  BACKEND_TOUCHED=0
  if [ "$PREV_REF" = "$NEW_REF" ] && has_next_prod_build; then
    CLIENT_BUILD=0
    if command -v node >/dev/null 2>&1 && [ -f scripts/client-deploy-fingerprint.js ]; then
      if ! node scripts/client-deploy-fingerprint.js match >/dev/null 2>&1; then
        echo "ℹ️  client/package-lock or next.config changed since last production build — will rebuild client."
        CLIENT_BUILD=1
        CLIENT_INSTALL=1
      fi
    fi
    if [ "$CLIENT_BUILD" = "0" ] && command -v node >/dev/null 2>&1 && [ -f scripts/verify-client-runtime.js ]; then
      if ! node scripts/verify-client-runtime.js --quick >/dev/null 2>&1; then
        echo "ℹ️  Client node_modules out of sync with package.json — will reinstall and rebuild."
        CLIENT_BUILD=1
        CLIENT_INSTALL=1
      fi
    fi
    if [ "$CLIENT_BUILD" = "0" ]; then
      echo "ℹ️  No new commits and production build is current — skipping client build (KC_FORCE_CLIENT_BUILD=1 to rebuild)."
    fi
  else
    CLIENT_BUILD=1
    CLIENT_INSTALL=1
  fi
else
  if echo "$CHANGED" | grep -qE '^client/'; then
    CLIENT_BUILD=1
  else
    CLIENT_BUILD=0
    echo "ℹ️  No client/ changes in this pull — skipping client build."
  fi

  if echo "$CHANGED" | grep -qE '^client/package(-lock)?\.json'; then
    CLIENT_INSTALL=1
    CLIENT_CLEAN=1
  fi

  if echo "$CHANGED" | grep -qE '^client/next\.config'; then
    CLIENT_CLEAN=1
  fi

  BACKEND_TOUCHED=0
  if echo "$CHANGED" | grep -qE '^(server\.js|services/|migrations/|middleware/|routes/|package(-lock)?\.json|scripts/)'; then
    BACKEND_TOUCHED=1
  elif ! echo "$CHANGED" | grep -qvE '^(client/|\.cursor|README\.md|deploy\.sh)$'; then
    BACKEND_TOUCHED=0
  else
    BACKEND_TOUCHED=1
  fi
fi

if [ "${KC_FORCE_CLIENT_CLEAN:-}" = "1" ] || [ "${KC_FORCE_CLIENT_CLEAN:-}" = "true" ]; then
  CLIENT_CLEAN=1
fi

chmod +x scripts/start-kc-frontend.sh scripts/pm2-apply-kcjewellers.sh scripts/pm2-apply-frontend.sh 2>/dev/null || true
FRONTEND_UNHEALTHY="client/.deploy-frontend-unhealthy"
BUILD_IN_PROGRESS="client/.deploy-client-build-in-progress" # also created inside client/ during npm run build

if [ -f "$FRONTEND_UNHEALTHY" ] || [ -f "$BUILD_IN_PROGRESS" ] || [ -f client/.deploy-client-build-in-progress ]; then
  echo "ℹ️  Prior deploy/rebuild did not finish healthy — forcing client rebuild."
  CLIENT_BUILD=1
  CLIENT_INSTALL=1
fi

# Legacy: old deploys used .next-staging — recover if live build is missing.
if [ ! -f client/.next/BUILD_ID ] && [ -f client/.next-staging/BUILD_ID ]; then
  echo "ℹ️  Recovering client/.next from legacy .next-staging…"
  rm -rf client/.next
  cp -a client/.next-staging client/.next
fi

if [ "$CLIENT_BUILD" = "1" ]; then
  if [ ! -d client/node_modules ]; then
    CLIENT_INSTALL=1
  fi
fi

if [ "$CLIENT_BUILD" = "0" ]; then
  export KC_SKIP_FRONTEND_STOP=1
  if ! has_next_prod_build; then
    echo "⚠️  No Next production build (client/.next/BUILD_ID) — forcing client build."
    CLIENT_BUILD=1
    CLIENT_INSTALL=0
    if [ ! -d client/node_modules ]; then
      CLIENT_INSTALL=1
    fi
    unset KC_SKIP_FRONTEND_STOP
  fi
fi

if [ "$CLIENT_BUILD" = "1" ] && ! has_next_prod_build && [ "$CLIENT_CLEAN" != "1" ]; then
  if [ -d client/.next ] && [ ! -f client/.next/BUILD_ID ]; then
    echo "   Removing broken client/.next (no BUILD_ID)…"
    rm -rf client/.next
  fi
fi

echo ""
echo "2/5: Running database migrations…"
npm run migrate
step_time

if [ "$CLIENT_BUILD" = "1" ]; then
  # API fetches during `next build` log "Retrying 1/3…" when kc-backend is stopped.
  if command -v pm2 >/dev/null 2>&1 && pm2 describe kc-backend >/dev/null 2>&1; then
    backend_pid=$(pm2 pid kc-backend 2>/dev/null || true)
    if [ -z "$backend_pid" ] || [ "$backend_pid" = "0" ]; then
      echo "   Starting kc-backend before client build…"
      pm2 start kc-backend 2>/dev/null || true
      sleep 2
    fi
  fi
  echo ""
  echo "3/5: Stopping kc-frontend (502 during compile — normal on 2GB VPS)…"
  if command -v pm2 >/dev/null 2>&1; then
    pm2 stop kc-frontend 2>/dev/null || true
  fi
  step_time

  echo ""
  echo "4/5: Client dependencies and Next.js build → client/.next…"
  cd client
  HAD_PREV=0
  if [ -f .next/BUILD_ID ]; then
    rm -rf .next-prev-deploy
    mv .next .next-prev-deploy
    HAD_PREV=1
  elif [ "$CLIENT_CLEAN" = "1" ]; then
    rm -rf .next
  fi

  if [ "$CLIENT_INSTALL" = "1" ]; then
    echo "   npm ci (client package-lock changed or missing node_modules)…"
    npm ci --prefer-offline --no-audit --no-fund
  else
    echo "   Skipping npm install (client lockfile unchanged)."
  fi
  export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=1536}"
  export NEXT_TELEMETRY_DISABLED=1
  unset KC_NEXT_DIST_DIR KC_NEXT_BUILD_STAGING
  date -Iseconds >.deploy-client-build-in-progress
  if ! npm run build; then
    rm -f .deploy-client-build-in-progress
    if [ "$HAD_PREV" = "1" ] && [ -f .next-prev-deploy/BUILD_ID ]; then
      echo "   Restoring previous client/.next after failed build…"
      rm -rf .next
      mv .next-prev-deploy .next
    fi
    cd ..
    if command -v pm2 >/dev/null 2>&1; then
      bash scripts/pm2-apply-frontend.sh 2>/dev/null || true
    fi
    echo "❌ next build failed."
    exit 1
  fi
  rm -f .deploy-client-build-in-progress
  rm -rf .next-prev-deploy
  if [ ! -f .next/BUILD_ID ]; then
    echo "❌ next build did not produce client/.next/BUILD_ID — aborting."
    cd ..
    exit 1
  fi
  for f in .env .env.production .env.local; do
    if [ -f "$f" ] && grep -q '^KC_NEXT_DIST_DIR=' "$f" 2>/dev/null; then
      sed -i '/^KC_NEXT_DIST_DIR=/d' "$f" || true
    fi
  done
  cd ..
  node scripts/client-deploy-fingerprint.js write
  step_time
else
  echo ""
  echo "3–4/5: Skipped — no client rebuild required."
  step_time
fi

if echo "$CHANGED" | grep -qE '^package(-lock)?\.json'; then
  echo ""
  echo "   Root package changed — installing backend dependencies…"
  npm ci --omit=dev --prefer-offline --no-audit --no-fund
  step_time
fi

echo ""
echo "5/5: Restarting PM2…"
pm2_restart_if_exists() {
  local name="$1"
  if pm2 describe "$name" >/dev/null 2>&1; then
    pm2 restart "$name" --update-env
    return 0
  fi
  return 1
}
pm2_start_if_stopped() {
  local name="$1"
  if ! pm2 describe "$name" >/dev/null 2>&1; then
    return 1
  fi
  local pid
  pid=$(pm2 pid "$name" 2>/dev/null || true)
  if [ -z "$pid" ] || [ "$pid" = "0" ]; then
    echo "   Starting $name (was stopped)…"
    pm2 start "$name"
    return 0
  fi
  return 1
}
pm2_restart_update_env() {
  local name="$1"
  if pm2 describe "$name" >/dev/null 2>&1; then
    pm2 restart "$name" --update-env
    return 0
  fi
  return 1
}

if command -v pm2 >/dev/null 2>&1; then
  if [ "$CLIENT_BUILD" = "1" ]; then
    echo "   Starting kc-frontend after client build…"
    bash scripts/pm2-apply-frontend.sh
    if [ "$BACKEND_TOUCHED" = "1" ]; then
      pm2_restart_update_env kc-backend || pm2_restart_if_exists kc-backend || true
    fi
  elif [ "$BACKEND_TOUCHED" = "1" ]; then
    restarted=0
    pm2_restart_update_env kc-backend && restarted=1
    pm2_restart_update_env gaurav-app && restarted=1
    if [ "$restarted" = "0" ]; then
      pm2_restart_if_exists kc-backend && restarted=1
      pm2_restart_if_exists gaurav-app && restarted=1
    fi
    if [ "$restarted" = "0" ]; then
      pm2 restart all --update-env || pm2 restart all
    fi
  elif [ "$CLIENT_BUILD" = "0" ] && [ "$BACKEND_TOUCHED" = "0" ]; then
    echo "   No backend/client code changes — PM2 left running (health check below)."
  fi
  # Backend-only deploy must not leave Next.js down (502 from nginx).
  pm2_start_if_stopped kc-frontend
  pm2_start_if_stopped kc-backend
  pm2_start_if_stopped gaurav-app
  if command -v node >/dev/null 2>&1 && [ -f scripts/ensure-frontend-after-deploy.js ]; then
    if ! node scripts/ensure-frontend-after-deploy.js; then
      echo "   Frontend probe failed — re-applying PM2 start script…"
      bash scripts/pm2-apply-frontend.sh 2>/dev/null || true
      sleep 12
      if ! node scripts/ensure-frontend-after-deploy.js; then
        if [ -f scripts/vps-fix-frontend-now.sh ]; then
          echo "   Running vps-fix-frontend-now.sh (KC_NEXT_DIST_DIR / PM2 start script)…"
          bash scripts/vps-fix-frontend-now.sh || true
        fi
      fi
    fi
  fi

  echo ""
  echo "   Verifying backend health on :4000…"
  sleep 2
  if curl -fsS --max-time 8 http://127.0.0.1:4000/api/health >/dev/null 2>&1; then
    echo "   ✓ Backend health OK"
  else
    echo "   ❌ Backend not responding on http://127.0.0.1:4000/api/health"
    echo "   Site API/CORS/WebSocket will fail until this is fixed."
    echo "   Run: bash scripts/vps-recover-backend.sh"
    echo "   Or: pm2 logs kc-backend --err --lines 80 --nostream"
    pm2 logs kc-backend --err --lines 40 --nostream || true
  fi
else
  echo "   pm2 not found — skip restart."
fi
step_time

END_TS=$(date +%s)
TOTAL=$((END_TS - START_TS))
echo ""
echo "✅ Deployment completed successfully! (${TOTAL}s total)"
if [ "$CLIENT_BUILD" = "0" ]; then
  echo "   Tip: backend-only deploy — storefront stayed online during migrate."
fi
if [ "$CLIENT_BUILD" = "1" ] && [ -f client/.env ]; then
  if grep -qE '^NEXT_PUBLIC_API_URL=https://api\.kcjewellers\.co\.in' client/.env 2>/dev/null; then
    echo "⚠️  client/.env still points NEXT_PUBLIC_API_URL at api.kcjewellers.co.in."
    echo "   Prefer same-origin: NEXT_PUBLIC_API_URL=https://kcjewellers.co.in (Next rewrites /api → Express)."
  fi
fi