#!/bin/sh
set -eu
if [ "${1:-}" = --stability ]; then
  status=0
  for round in 1 2 3; do
    export SIDECHAT_ROUND=$round
    sh "$0" --active-race || status=1
    sh "$0" --active-discuss || status=1
    sh "$0" --real partial || status=1
    sh "$0" --parallel normal || status=1
  done
  exit "$status"
fi
if [ "${1:-}" = --matrix ]; then
  status=0
  shift
  if [ "$#" = 0 ]; then set -- warmup revert tie notice reference maintenance refresh; fi
  for scenario do
    if [ "$scenario" = refresh ]; then
      sh "$0" --refresh || status=1
      continue
    fi
    for mode in --control --real; do
      sh "$0" "$mode" "$scenario" || status=1
    done
  done
  exit "$status"
fi
if [ "${1:-}" = --regression ]; then
  status=0
  for mode in --panel --steer --idle --stop --held --lifecycle --lost; do
    sh "$0" "$mode" || status=1
  done
  exit "$status"
fi
export HERMES_ROOT="${HERMES_ROOT:-$HOME/.hermes/hermes-agent}"
if [ -z "${HERMES_E2E_PYTHON:-}" ]; then
  HERMES_E2E_PYTHON=$(python3 - <<'PY'
import json, os, pathlib
installs = list((pathlib.Path.home()/'.hermes/installs').glob('*/facts.json'))
if len(installs) == 1:
    print(json.loads(installs[0].read_text())['packages']['venv']['environment'] + '/bin/python')
else:
    print(os.environ['HERMES_ROOT'] + '/venv/bin/python')
PY
)
  export HERMES_E2E_PYTHON
fi
if [ -z "${HERMES_E2E_CHROMIUM:-}" ]; then
  for bin in "$HOME"/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell; do
    if [ -x "$bin" ]; then export HERMES_E2E_CHROMIUM="$bin"; fi
  done
fi
exec "$HERMES_ROOT/apps/desktop/node_modules/.bin/tsx" "$(dirname "$0")/desktop.mjs" "$@"
