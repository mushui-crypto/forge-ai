#!/usr/bin/env bash
set -Eeuo pipefail
source "$(dirname -- "$0")/common.sh"
[[ $(docker inspect -f '{{.Image}}' "$RELEASE_APP_CONTAINER") == "$OLD" ]] || die 'production drift'
STAGE=${RELEASE_STAGE}
CANDIDATE=$(cat "$STAGE/candidate.id")
[[ $(docker image inspect "$CANDIDATE" -f '{{.Id}}') == "$CANDIDATE" ]] || die 'candidate absent'
verify_image
BACKUP=$(mktemp -d "${RELEASE_ROOT}/deployment-backups/release.XXXXXX")
echo "private recovery directory: $BACKUP"
cp -p compose.override.yaml "$BACKUP/compose.before"
cp -p "$SITE" "$BACKUP/site.before"
# No automatic old-worker fallback: an incomplete cutover keeps the gate closed.
trap 'echo "STOP: retain maintenance; recover with reviewed rollback and recorded directory" >&2' ERR
export RELEASE_CANDIDATE=$CANDIDATE
python3 "$SCRIPT_DIR/config.py" image compose.override.yaml "$BACKUP/compose.tagged"
cp "$BACKUP/compose.tagged" "$BACKUP/compose.next"
docker compose config --format json > "$BACKUP/config.before.json"
docker compose -f compose.yaml -f "$BACKUP/compose.next" config --format json > "$BACKUP/config.next.json"
python3 "$SCRIPT_DIR/config.py" flags "$BACKUP/config.before.json" "$BACKUP/config.next.json"
gate
zero
docker compose stop -t 45 app
zero
source "$SCRIPT_DIR/backup.sh"
verify_image
docker compose -f compose.yaml -f "$BACKUP/compose.next" run --rm --no-deps --entrypoint node app --experimental-strip-types --input-type=module -e 'import {createPostgresPool,migratePostgres} from "/app/server/src/persistence/postgres.ts";const p=createPostgresPool(process.env.DATABASE_URL);try{await migratePostgres(p)}finally{await p.end()}'
cp -p "$BACKUP/compose.next" compose.override.yaml
docker compose up -d --no-deps --no-build app
[[ $(docker inspect -f '{{.Image}}' "$RELEASE_APP_CONTAINER") == "$CANDIDATE" ]]
printf '%s\n' "$CANDIDATE" > "$BACKUP/expected.id"
(cd "$BACKUP" && sha256sum compose.before site.before old.id candidate.id db.dump > recovery.sha256)
ready
# Keep maintenance closed for explicit read-only asset/history signoff.
echo "CUTOVER COMPLETE; gate remains closed. Read-only signoff then explicit reopen required."
