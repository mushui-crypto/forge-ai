#!/usr/bin/env bash
# Invoke only inside the existing rollout's bounded smoke window.
set -euo pipefail
origin=${1:?public origin}
qa=${2:?private QA fixture file or --browser-session}
out=${3:?new evidence directory}
service=${4:?read-only service and image check}
consistency=${5:?read-only data and history check}
here=$(cd "$(dirname "$0")" && pwd)
mkdir -m 700 "$out"
gate(){
  local name=$1
  shift
  if "$@" >"$out/$name.log" 2>&1; then
    echo "$name PASS" | tee -a "$out/status"
  else
    echo "$name FAIL" | tee -a "$out/status" >&2
    return 1
  fi
}
browser(){
  local view scenario
  for view in canvas assets workflows; do
    node --experimental-strip-types "$here/ag-rec-browser.mjs" "$origin" "$qa" "$view" "$out" || return 1
  done
  for scenario in cancelled artifact clarification game-plan; do
    local log="$out/director-$scenario.log"
    if ! node --experimental-strip-types "$here/ag-rec-director.mjs" "$origin" "$scenario" "$out" >"$log" 2>&1; then
      # All network API traffic is blocked in this synthetic Director fixture.
      grep -q '^Error: CDP timeout:' "$log" || return 1
      node --experimental-strip-types "$here/ag-rec-director.mjs" "$origin" "$scenario" "$out" >>"$log" 2>&1 || return 1
    fi
  done
}
if [[ "$qa" == --browser-session ]]; then
  reads=${6:?authenticated business reads using the active browser session}
  views=${7:?browser verification with evidence from the active session}
  gate service "$service"
  gate business "$reads"
  gate consistency "$consistency"
  gate browser "$views"
else
  gate session node "$here/ag-rec-session.mjs" check "$origin" "$qa"
  gate service "$service"
  gate business python3 "$here/ag-rec-business.py" "$origin" "$qa" --parallel
  gate consistency "$consistency"
  gate browser browser
fi
