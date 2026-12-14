#!/bin/bash
#
# VPS deploy (preferred): git fetch + reset → migrate → smart client build → PM2
#
# Optional env:
#   KC_FORCE_CLIENT_BUILD=1   — full Next rebuild (same as manual README steps)
#   KC_FORCE_CLIENT_CLEAN=1   — rm -rf client/.next before build
#   KC_DEPLOY_BRANCH=master
#
# Emergency manual (equivalent): bash scripts/manual-deploy-equivalent.sh
# Recover after failed build:   bash scripts/recover-after-failed-deploy.sh

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$REPO_ROOT"

DEPLOY_BRANCH="${KC_DEPLOY_BRANCH:-master}"
START_TS=$(date +%s)
CLIENT_BUILD_LOG="client/.deploy-last-build.log"

step_time() {
  local now elapsed
  now=$(date +%s)
  elapsed=$((now - START_TS))
  printf '   (%ss elapsed)\n' "$elapsed"
}

has_next_prod_build() {
  [ -f client/.next/BUILD_ID ]
}

restore_client_next_after_failed_build() {
  cd "$REPO_ROOT/client"
  rm -f .deploy-client-build-in-progress 2>/dev/null || true
  if [ -f .next-prev-deploy/BUILD_ID ]; then
    echo "   Restoring previous client/.next after failed build…"
    rm -rf .next
    mv .next-prev-deploy .next
  fi
  cd "$REPO_ROOT"
}

deploy_failed() {
  local code=$?
  if [ -f client/.deploy-client-build-in-progress ]; then
    restore_client_next_after_failed_build
    if command -v pm2 >/dev/null 2>&1; then
      bash scripts/pm2-apply-frontend.sh 2>/dev/null || pm2 start kc-frontend 2>/dev/null || true
    fi
    echo "❌ Deploy aborted — previous client/.next restored when possible."
    echo "   Full rebuild: KC_FORCE_CLIENT_BUILD=1 KC_FORCE_CLIENT_CLEAN=1 ./deploy.sh"
    echo "   Or: bash scripts/recover-after-failed-deploy.sh"
  fi
  exit "$code"
}
trap deploy_failed ERR

echo "Starting deployment process…"
echo "   branch: origin/${DEPLOY_BRANCH}"
echo "   Tip: use ./deploy.sh only — avoid mixing manual git reset + deploy in one session."

PREV_REF=""
if git rev-parse --verify HEAD >/dev/null 2>&1; then
  PREV_REF=$(git rev-parse HEAD)
fi

echo ""
echo "1/5: Fetching and resetting git…"
git fetch origin "${DEPLOY_BRANCH}"
git reset --hard "origin/${DEPLOY_BRANCH}"
NEW_REF=$(git rev-parse HEAD)

if [ "${KC_DEPLOY_REEXEC:-}" != "1" ] && [ -n "$PREV_REF" ] && [ "$PREV_REF" != "$NEW_REF" ]; then
  echo "   Git updated — re-running deploy with new deploy.sh from disk…"
  exec env KC_DEPLOY_REEXEC=1 KC_DEPLOY_FROM_REF="$PREV_REF" "$REPO_ROOT/deploy.sh" "$@"
fi
step_time

echo ""
echo "1b/5: Backend syntax check (fail fast before build)…"
node scripts/verify-backend-syntax.js
step_time

echo ""
echo "1c/5: Deploy plan (smart build vs fast path)…"
eval "$(node scripts/deploy-plan.js --shell "$PREV_REF" "$NEW_REF" "${KC_DEPLOY_FROM_REF:-}")"
CLIENT_BUILD="$DEPLOY_CLIENT_BUILD"
CLIENT_INSTALL="$DEPLOY_CLIENT_INSTALL"
CLIENT_CLEAN="$DEPLOY_CLIENT_CLEAN"
BACKEND_TOUCHED="$DEPLOY_BACKEND_RESTART"
echo "   HEAD: ${DEPLOY_PLAN_HEAD:0:12}"
echo "   Client build: $CLIENT_BUILD | Install: $CLIENT_INSTALL | Clean: $CLIENT_CLEAN"
echo "   Reasons: $DEPLOY_REASONS"
step_time

chmod +x scripts/start-kc-frontend.sh scripts/pm2-apply-kcjewellers.sh scripts/pm2-apply-frontend.sh 2>/dev/null || true

# Legacy staging folder
if [ ! -f client/.next/BUILD_ID ] && [ -f client/.next-staging/BUILD_ID ]; then
  echo "ℹ️  Recovering client/.next from legacy .next-staging…"
  rm -rf client/.next
  cp -a client/.next-staging client/.next
fi

if [ "$CLIENT_BUILD" = "1" ] && [ "$CLIENT_CLEAN" = "1" ]; then
  echo "   KC_FORCE_CLIENT_CLEAN — removing client/.next before build."
  rm -rf client/.next
fi

if [ "$CLIENT_BUILD" = "1" ] && [ -d client/.next ] && [ ! -f client/.next/BUILD_ID ]; then
  echo "   Removing broken client/.next (no BUILD_ID)…"
  rm -rf client/.next
fi

echo ""
echo "2/5: Running database migrations…"
npm run migrate
step_time

if [ "$CLIENT_BUILD" = "1" ]; then
  if command -v pm2 >/dev/null 2>&1 && pm2 describe kc-backend >/dev/null 2>&1; then
    backend_pid=$(pm2 pid kc-backend 2>/dev/null || true)
    if [ -z "$backend_pid" ] || [ "$backend_pid" = "0" ]; then
      echo "   Starting kc-backend before client build…"
      pm2 start kc-backend 2>/dev/null || true
      sleep 2
    fi
  fi
  echo ""
  echo "3/5: Stopping kc-frontend (502 during compile is normal on 2GB VPS)…"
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
  fi

  if [ "$CLIENT_INSTALL" = "1" ]; then
    if [ ! -d node_modules ] || [ "$CLIENT_CLEAN" = "1" ]; then
      echo "   npm ci (clean install)…"
      npm ci --prefer-offline --no-audit --no-fund
    else
      echo "   npm install (lockfile unchanged — matches manual VPS steps)…"
      npm install --prefer-offline --no-audit --no-fund
    fi
  else
    echo "   Skipping npm install (node_modules present and lockfile unchanged)."
  fi

  export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=1536}"
  export NEXT_TELEMETRY_DISABLED=1
  unset KC_NEXT_DIST_DIR KC_NEXT_BUILD_STAGING
  for f in .env .env.production .env.local; do
    if [ -f "$f" ]; then
      sed -i '/^KC_NEXT_DIST_DIR=/d' "$f" 2>/dev/null || true
    fi
  done
  date -Iseconds >.deploy-client-build-in-progress
  set +e
  npm run build 2>&1 | tee "$CLIENT_BUILD_LOG"
  build_ok=${PIPESTATUS[0]}
  set -e
  rm -f .deploy-client-build-in-progress

  if [ "$build_ok" -ne 0 ]; then
    if [ "$HAD_PREV" = "1" ] && [ -f .next-prev-deploy/BUILD_ID ]; then
      rm -rf .next
      mv .next-prev-deploy .next
    fi
    cd "$REPO_ROOT"
    bash scripts/pm2-apply-frontend.sh 2>/dev/null || true
    echo ""
    echo "❌ next build failed (log: client/.deploy-last-build.log)."
    echo "   Retry full rebuild: KC_FORCE_CLIENT_BUILD=1 KC_FORCE_CLIENT_CLEAN=1 ./deploy.sh"
    exit 1
  fi

  if [ ! -f .next/BUILD_ID ]; then
    if [ "$HAD_PREV" = "1" ] && [ -f .next-prev-deploy/BUILD_ID ]; then
      rm -rf .next
      mv .next-prev-deploy .next
    fi
    cd "$REPO_ROOT"
    echo "❌ next build did not produce client/.next/BUILD_ID — aborting."
    exit 1
  fi
  rm -rf .next-prev-deploy
  cd "$REPO_ROOT"
  node scripts/client-deploy-fingerprint.js write
  step_time
else
  echo ""
  echo "3–4/5: Skipped — client build not required."
  step_time
fi

if [ "$DEPLOY_ROOT_NPM_CI" = "1" ]; then
  echo ""
  echo "   Root package changed — npm ci (backend)…"
  npm ci --omit=dev --prefer-offline --no-audit --no-fund
  step_time
fi

echo ""
echo "5/5: Restarting PM2…"
pm2_restart_update_env() {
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
    pm2 start "$name" --update-env
    return 0
  fi
  return 1
}

if command -v pm2 >/dev/null 2>&1; then
  if [ "$CLIENT_BUILD" = "1" ]; then
    echo "   Applying kc-frontend (next start @ 127.0.0.1:3001)…"
    bash scripts/pm2-apply-frontend.sh
  fi
  if [ "$BACKEND_TOUCHED" = "1" ]; then
    echo "   Restarting kc-backend --update-env…"
    pm2_restart_update_env kc-backend || pm2_start_if_stopped kc-backend || true
  fi
  pm2_start_if_stopped kc-frontend
  pm2_start_if_stopped kc-backend
  pm2_restart_update_env gaurav-app 2>/dev/null || true

  if command -v node >/dev/null 2>&1 && [ -f scripts/ensure-frontend-after-deploy.js ]; then
  set +e
    node scripts/ensure-frontend-after-deploy.js
    probe_ok=$?
  set -e
    if [ "$probe_ok" -ne 0 ]; then
      echo "   Frontend probe failed — re-applying PM2 start script…"
      bash scripts/pm2-apply-frontend.sh 2>/dev/null || true
      sleep 12
      set +e
      node scripts/ensure-frontend-after-deploy.js
      probe_ok=$?
      set -e
      if [ "$probe_ok" -ne 0 ] && [ -f scripts/vps-fix-frontend-now.sh ]; then
        bash scripts/vps-fix-frontend-now.sh || true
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
    echo "   Run: pm2 logs kc-backend --err --lines 80 --nostream"
    pm2 logs kc-backend --err --lines 40 --nostream || true
  fi
else
  echo "   pm2 not found — skip restart."
fi
step_time

trap - ERR
rm -f client/.deploy-client-build-in-progress client/.deploy-frontend-unhealthy 2>/dev/null || true
node scripts/deploy-write-state.js "$CLIENT_BUILD"

END_TS=$(date +%s)
TOTAL=$((END_TS - START_TS))
echo ""
echo "✅ Deployment completed successfully! (${TOTAL}s total)"
if [ "$CLIENT_BUILD" = "0" ]; then
  echo "   Fast path — storefront stayed online; backend restarted after migrate."
fi
if [ "$CLIENT_BUILD" = "1" ] && [ -f client/.env ]; then
  if grep -qE '^NEXT_PUBLIC_API_URL=https://api\.kcjewellers\.co\.in' client/.env 2>/dev/null; then
    echo "⚠️  client/.env still points NEXT_PUBLIC_API_URL at api.kcjewellers.co.in."
    echo "   Prefer same-origin: NEXT_PUBLIC_API_URL=https://kcjewellers.co.in"
  fi
fi