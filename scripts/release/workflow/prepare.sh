#!/usr/bin/env bash
set -Eeuo pipefail
source "$(dirname -- "$0")/common.sh"
STAGE=${RELEASE_STAGE}
ARCHIVE=${RELEASE_ARCHIVE}
[[ $(sha256sum "$ARCHIVE" | cut -d' ' -f1) == ${RELEASE_ARCHIVE_SHA} ]] || die 'archive drift'
[[ $(docker image inspect "${RELEASE_OLD_TAG}" -f '{{.Id}}') == "$OLD" ]] || die 'base tag drift'
mkdir "$STAGE"
python3 "$SCRIPT_DIR/verify_archive.py" "$ARCHIVE"
tar -xzf "$ARCHIVE" -C "$STAGE"
python3 "$SCRIPT_DIR/provenance.py" "$STAGE"
# BuildKit resolves a dedicated local tag; verify its immutable source before/after.
BASE_TAG=${RELEASE_BASE_TAG}
docker tag "$OLD" "$BASE_TAG"
[[ $(docker image inspect "$BASE_TAG" -f '{{.Id}}') == "$OLD" ]] || die 'local base identity drift'
docker image inspect "$OLD" > "$STAGE/base.identity.json"
python3 "$SCRIPT_DIR/dockerfile.py" "$STAGE/Dockerfile.release" "$STAGE/base.identity.json" "$BASE_TAG" "$STAGE/Dockerfile.pinned"
docker build --pull=false --network none -f "$STAGE/Dockerfile.pinned" -t "${RELEASE_TARGET_TAG}" "$STAGE"
[[ $(docker image inspect "$BASE_TAG" -f '{{.Id}}') == "$OLD" ]] || die 'base tag changed during build'
CANDIDATE=$(docker image inspect "${RELEASE_TARGET_TAG}" -f '{{.Id}}')
docker image inspect "$CANDIDATE" > "$STAGE/candidate.identity.json"
python3 "$SCRIPT_DIR/base_layers.py" "$STAGE/base.identity.json" "$STAGE/candidate.identity.json" "$OLD"
cid=$(docker create --network none "$CANDIDATE")
trap 'docker rm "$cid" >/dev/null' EXIT
mkdir "$STAGE/extracted"
for path in dist src server; do docker cp "$cid:/app/$path" "$STAGE/extracted/$path"; done
python3 "$SCRIPT_DIR/provenance.py" "$STAGE" "$STAGE/extracted"
printf '%s\n' "$CANDIDATE" > "$STAGE/candidate.id"
sha256sum "$RELEASE_PROVENANCE" > "$STAGE/provenance.sha256"
