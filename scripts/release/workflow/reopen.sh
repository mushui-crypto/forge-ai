#!/usr/bin/env bash
set -Eeuo pipefail
source "$(dirname -- "$0")/common.sh"
BACKUP=${1:?provide recovery directory}
[[ ${RELEASE_READ_ONLY_SIGNOFF:-} == yes && $BACKUP == ${RELEASE_ROOT}/deployment-backups/release.* ]] || die 'explicit read-only signoff required'
bind_backup
current_known
[[ $(docker inspect -f '{{.Image}}' "$RELEASE_APP_CONTAINER") == "$(cat "$BACKUP/expected.id")" ]] || die 'image differs from signed-off outcome'
gate_live
zero
health
cp -p "$BACKUP/site.before" "$SITE"
reload_site
health
reopened_live
