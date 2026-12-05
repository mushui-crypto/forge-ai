#!/usr/bin/env bash
# HTTP/sleep budget: 10*2s + 9*1s. This is NOT a whole-function deadline:
# up to 20 Docker inspections each retain the common.sh 900s CLI timeout.
# Python/local scheduling and cleanup add overhead; no timeout was widened.
ready(){
 local attempt code body expected
 expected=${CANDIDATE:-$OLD}
 [[ ${RELEASE_READY_OLD:-no} != yes ]] || expected=$OLD
 body=$(mktemp)
 for attempt in {1..10}; do
  if [[ $(docker inspect -f '{{.Image}}' "$RELEASE_APP_CONTAINER") != "$expected" ||
        $(docker inspect -f '{{.State.Running}}' "$RELEASE_APP_CONTAINER") != true ]]; then
   rm -f "$body"; die 'ready: wrong image or stopped container'
  fi
  code=$(curl --silent --show-error --connect-timeout 1 --max-time 2 -o "$body" -w '%{http_code}' "$RELEASE_HEALTH_URL") || code=000
  if [[ $code == 200 ]]; then
   if python3 -c 'import json,sys;d=json.load(open(sys.argv[1]));s=d.get("status") or (d.get("data") or {}).get("status");sys.exit(0 if s=="ok" else 1)' "$body"; then
    rm -f "$body"; return 0
   fi
   rm -f "$body"; die 'ready: invalid health body'
  fi
  case $code in 000|502|503) ;; *) rm -f "$body"; die "ready: unexpected HTTP $code" ;; esac
  [[ $attempt == 10 ]] || sleep 1
 done
 rm -f "$body"; die 'ready: bounded startup probes exhausted; retain maintenance'
}
