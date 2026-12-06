#!/usr/bin/env bash
set -Eeuo pipefail
[[ $# == 3 ]] || { echo 'Supply three existing immutable local image IDs' >&2; exit 1; }
SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# Explicit, costly group: missing daemon/images/Python must fail, never skip.
command -v python3 >/dev/null
docker info >/dev/null
python3 -u "$SCRIPT_DIR/docker_regression.py" "$@"
