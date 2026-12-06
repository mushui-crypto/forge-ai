#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
DOCKER_BIN=$(type -P docker)
docker(){ timeout 900 "$DOCKER_BIN" "$@"; }
die(){ echo "STOP: $*" >&2; exit 1; }
# Operator-supplied non-secret release profile; no production defaults.
required=(RELEASE_SHA RELEASE_ROOT RELEASE_HOST RELEASE_SITE RELEASE_HEALTH_URL
 RELEASE_OLD_ID RELEASE_OLD_TAG RELEASE_TARGET_TAG RELEASE_BASE_TAG RELEASE_STAGE
 RELEASE_ARCHIVE RELEASE_ARCHIVE_SHA RELEASE_APP_CONTAINER RELEASE_DB_CONTAINER
 RELEASE_CADDY_CONTAINER RELEASE_DB_USER RELEASE_DB_NAME RELEASE_CADDY_ORIGINAL
 RELEASE_PROVENANCE RELEASE_ARCHIVE_MANIFEST)
for key in "${required[@]}"; do [[ -n ${!key:-} ]] || die "missing $key"; export "$key"; done
[[ $RELEASE_SHA =~ ^[a-f0-9]{40}$ && $RELEASE_OLD_ID =~ ^sha256:[a-f0-9]{64}$ && $RELEASE_ARCHIVE_SHA =~ ^[a-f0-9]{64}$ ]] || die "invalid identity"
[[ ${RELEASE_APPROVED_SHA:-} == "$RELEASE_SHA" ]] || die "explicit exact-SHA approval required"
[[ $(hostname) == "$RELEASE_HOST" ]] || die "wrong host"
[[ $RELEASE_ROOT == /* && ! -L $RELEASE_ROOT ]] || die "invalid release root"
SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
cd -- "$RELEASE_ROOT"
exec 9>.workflow-app-release.lock
flock -n 9 || die "release lock held"
source "$SCRIPT_DIR/ready.sh"
SITE=$RELEASE_SITE
OLD=$RELEASE_OLD_ID
zero(){
 local n
 n=$(docker compose exec -T db psql -XqAt -U "$RELEASE_DB_USER" -d "$RELEASE_DB_NAME" -v ON_ERROR_STOP=1 < "$SCRIPT_DIR/zero.sql") || die 'count query failed'
 [[ $n == 0 ]] || die 'unfinished or unknown recovery work; keep compatible worker, no provider calls'
}
status(){ curl --fail-with-body --silent --show-error --connect-timeout 3 --max-time 10 -o /dev/null -w '%{http_code}' "$@" "$RELEASE_HEALTH_URL"; }
gate_live(){
 local method code
 for method in POST PUT PATCH DELETE; do
  code=$(status -X "$method" 2>/dev/null) || [[ $code == 503 ]] || die 'gate probe failed'
  [[ $code == 503 ]] || die 'live write gate not effective'
 done
}
health(){ [[ $(status) == 200 ]] || die 'public health failed'; }
reopened_live(){
 local code
 health
 code=$(status -X POST 2>/dev/null) || [[ $code == 405 ]] || die 'reopen probe failed; entrance may already be open'
 [[ $code == 405 ]] || die 'expected original POST405; entrance may already be open'
}
reload_site(){
 docker exec "$RELEASE_CADDY_CONTAINER" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
 docker exec "$RELEASE_CADDY_CONTAINER" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
}
gate(){
 if ! grep -q '@release_writes' "$SITE"; then
  python3 "$SCRIPT_DIR/config.py" gate "$SITE" "$BACKUP/site.gated"
  docker cp "$BACKUP/site.gated" "$RELEASE_CADDY_CONTAINER":/tmp/release-site.caddy
  docker exec "$RELEASE_CADDY_CONTAINER" caddy validate --config /tmp/release-site.caddy --adapter caddyfile >/dev/null
  cp -p "$BACKUP/site.gated" "$SITE"
 fi
 reload_site
 gate_live
}
bind_backup(){
 [[ $BACKUP == ${RELEASE_ROOT}/deployment-backups/release.* && ! -L $BACKUP ]] || die 'bad recovery directory'
 (cd "$BACKUP" && sha256sum -c recovery.sha256 >/dev/null) || die 'recovery files changed'
 [[ $(cat "$BACKUP/old.id") == "$OLD" ]] || die 'wrong source identity'
 CANDIDATE=$(cat "$BACKUP/candidate.id")
 [[ $CANDIDATE =~ ^sha256:[a-f0-9]{64}$ ]] || die 'bad candidate identity'
}
current_known(){
 local actual
 actual=$(docker inspect -f '{{.Image}}' "$RELEASE_APP_CONTAINER")
 [[ $actual == "$OLD" || $actual == "$CANDIDATE" ]] || die 'unreviewed running image'
}
verify_image()(
 local cid= temp=
 cleanup_image(){ [[ -z $cid ]] || docker rm "$cid" >/dev/null; [[ -z $temp ]] || rm -rf -- "$temp"; }
 trap cleanup_image EXIT
 [[ $CANDIDATE =~ ^sha256:[a-f0-9]{64}$ ]] || die "invalid immutable image identity"
 cid=$(docker create --network none "$CANDIDATE")
 temp=$(mktemp -d)
 for path in dist src server; do docker cp "$cid:/app/$path" "$temp/$path"; done
 python3 "$SCRIPT_DIR/provenance.py" "$temp" || die "image content drift"
)
