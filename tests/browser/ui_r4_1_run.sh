#!/usr/bin/env bash
# Reuses the first S1 scripted-Provider Chromium fixture and installed Playwright image.
# Synthetic workspaces only: never calls live models, production or private science data.
set -euo pipefail
IMAGE="$1"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
PY="$(printenv BHWEB_TEST_PYTHON 2>/dev/null || true)"
if [ -z "$PY" ]; then PY="$REPO/.venv/bin/python"; fi
test -x "$PY"
test -s "$REPO/ui/client/dist/index.html"
WORK="$(mktemp -d)"
SERVER=""
cleanup() {
  if [ -n "$SERVER" ]; then
    kill "$SERVER" 2>/dev/null || true
    wait "$SERVER" 2>/dev/null || true
  fi
  rm -rf -- "$WORK"
}
trap cleanup EXIT INT TERM
export FIXTURE_DIR="$WORK"
export PATH="$HOME/.local/bin:$PATH"
export PYTHONPATH="$REPO/backend:$REPO/tests/contract:$REPO/tests"
export PYTHONDONTWRITEBYTECODE=1
unset LD_LIBRARY_PATH http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY || true
NO_PROXY="127.0.0.1,localhost" no_proxy="127.0.0.1,localhost" "$PY" \
  tests/browser/ui_r4_1_server.py > "$WORK/server.log" 2>&1 &
SERVER="$!"
for _ in $(seq 1 100); do
  if test -s "$WORK/port" && curl --noproxy '*' -fsS --max-time 1 \
    "http://127.0.0.1:$(cat "$WORK/port")/api/health" >/dev/null 2>&1; then
    break
  fi
  if ! kill -0 "$SERVER" 2>/dev/null; then cat "$WORK/server.log"; exit 1; fi
  sleep 0.2
done
test -s "$WORK/port"
BASE="http://127.0.0.1:$(cat "$WORK/port")"
CHECK=ui_r4_1_check.cjs
if [ "${BHWEB_R4_CANVAS_FIXTURE:-0}" = 1 ]; then CHECK=ui_r4_canvas_check.cjs; fi
docker run --rm --network host --user "$(id -u):$(id -g)" -e BASE="$BASE" \
  -v "$REPO/tests/browser/$CHECK:/work/check.cjs:ro" \
  --entrypoint node "$IMAGE" /work/check.cjs
