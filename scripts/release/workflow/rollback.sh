#!/usr/bin/env bash
set -Eeuo pipefail
source "$(dirname -- "$0")/common.sh"
BACKUP=${1:?provide recorded private recovery directory}
[[ $BACKUP == ${RELEASE_ROOT}/deployment-backups/release.* && -f $BACKUP/site.before && -f $BACKUP/compose.before ]] || die 'invalid recovery directory'
bind_backup
current_known
[[ $(docker image inspect "${RELEASE_OLD_TAG}" -f '{{.Id}}') == ${RELEASE_OLD_ID} ]] || die 'rollback image drift'
# Reuse existing gate, otherwise install it before checking compatible-worker drain.
gate
zero
docker compose stop -t 45 app
zero
python3 "$SCRIPT_DIR/config.py" rollback "$BACKUP/compose.before" "$BACKUP/compose.rollback"
cp -p "$BACKUP/compose.rollback" compose.override.yaml
docker compose up -d --no-deps --no-build app
[[ $(docker inspect -f '{{.Image}}' "$RELEASE_APP_CONTAINER") == ${RELEASE_OLD_ID} ]]
RELEASE_READY_OLD=yes ready
printf '%s\n' "$OLD" > "$BACKUP/expected.id"
echo 'ROLLBACK COMPLETE; keep gate until explicit read-only signoff. No DB restore/down migration.'
