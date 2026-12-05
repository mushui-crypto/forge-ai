#!/usr/bin/env bash
set -Eeuo pipefail
[[ ${BASH_SOURCE[0]} != "$0" && ${RELEASE_APPROVED_SHA:-} == ${RELEASE_SHA:-missing} ]] || { echo 'STOP: backup is sourced only by approved deployment' >&2; exit 1; }
# Sourced only after actual gate, first zero, stopped app and second zero.
printf '%s\n' "$OLD" > "$BACKUP/old.id"
printf '%s\n' "$CANDIDATE" > "$BACKUP/candidate.id"
docker compose exec -T db pg_dump -U "$RELEASE_DB_USER" -d "$RELEASE_DB_NAME" -Fc > "$BACKUP/db.dump"
test -s "$BACKUP/db.dump"
PG_IMAGE=$(docker inspect -f '{{.Image}}' "$RELEASE_DB_CONTAINER")
VERIFY_DB=$(docker run -d --network none -e POSTGRES_HOST_AUTH_METHOD=trust "$PG_IMAGE")
cleanup_restore(){ docker rm -fv "$VERIFY_DB" >/dev/null; }
trap 'cleanup_restore' EXIT
ready=no
for attempt in $(seq 1 30); do
 if docker exec "$VERIFY_DB" pg_isready -U postgres >/dev/null 2>&1; then ready=yes; break; fi
 sleep 1
done
[[ $ready == yes ]] || die 'isolated restore DB not ready'
docker exec "$VERIFY_DB" createdb -U postgres release_restore
docker exec -i "$VERIFY_DB" pg_restore -U postgres -d release_restore --exit-on-error --no-owner --no-acl < "$BACKUP/db.dump"
docker exec "$VERIFY_DB" psql -XqAt -U postgres -d release_restore -v ON_ERROR_STOP=1 -c 'SELECT version,checksum FROM schema_migrations ORDER BY version' > "$BACKUP/restored-ledger"
docker compose exec -T db psql -XqAt -U "$RELEASE_DB_USER" -d "$RELEASE_DB_NAME" -v ON_ERROR_STOP=1 -c 'SELECT version,checksum FROM schema_migrations ORDER BY version' > "$BACKUP/source-ledger"
cmp "$BACKUP/source-ledger" "$BACKUP/restored-ledger" || die 'restored migration ledger differs'
cleanup_restore
trap - EXIT
echo 'isolated full restore and ledger comparison passed; snapshot taken after app stopped'

(cd "$BACKUP" && sha256sum compose.before site.before old.id candidate.id db.dump > recovery.sha256)
