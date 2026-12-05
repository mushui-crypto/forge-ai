#!/usr/bin/env bash
set -Eeuo pipefail
SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# Required dependencies and failures are never converted into skips.
command -v python3 >/dev/null
for script in "$SCRIPT_DIR"/*.sh; do bash -n "$script"; done
python3 -m compileall -q "$SCRIPT_DIR"
python3 "$SCRIPT_DIR/regression_test.py"
