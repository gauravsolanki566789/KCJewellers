#!/bin/bash
# Same outcome as the README manual steps, but via deploy.sh (migrate + syntax check + health probes).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export KC_FORCE_CLIENT_BUILD=1
export KC_FORCE_CLIENT_CLEAN=1
exec "$ROOT/deploy.sh" "$@"