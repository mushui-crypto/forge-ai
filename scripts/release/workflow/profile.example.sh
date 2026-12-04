# Non-secret operator configuration; fill every value, export via set -a.
# No executable production defaults. Keep instance profile outside Git.
RELEASE_SHA=
RELEASE_ROOT=
RELEASE_HOST=
RELEASE_SITE=
RELEASE_HEALTH_URL=
RELEASE_OLD_ID=
RELEASE_OLD_TAG=
RELEASE_TARGET_TAG=
RELEASE_BASE_TAG=
RELEASE_STAGE=
RELEASE_ARCHIVE=
RELEASE_ARCHIVE_SHA=
RELEASE_APP_CONTAINER=
RELEASE_DB_CONTAINER=
RELEASE_CADDY_CONTAINER=
RELEASE_DB_USER=
RELEASE_DB_NAME=
RELEASE_CADDY_ORIGINAL=
RELEASE_PROVENANCE=
RELEASE_ARCHIVE_MANIFEST=
# Set to required when the deployment has an Asset Worker; set to absent only
# after confirming the worker URL/service is not configured for this deployment.
RELEASE_WORKER_MODE=
# Export only during approved action:
# RELEASE_APPROVED_SHA must equal RELEASE_SHA
# RELEASE_READ_ONLY_SIGNOFF=yes only after actual read-only signoff
# RELEASE_WORKER_TOKEN and RELEASE_WORKER_EXPECTED are private inputs when worker mode is required
