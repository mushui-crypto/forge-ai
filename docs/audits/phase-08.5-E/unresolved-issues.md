# Unresolved Issues and Follow-up

## Before production rollout

1. Select and configure the production S3-compatible service, TLS endpoint, bucket provisioning/permissions, CORS allowlist and credential rotation. Only local RustFS was used in this phase.
2. Define retention and schedule for explicit upload staging cleanup and deletion-job retries. E stores durable records and exposes recovery operations but does not add a Worker or scheduler.
3. Decide whether a global object inventory reconciliation tool is required. Current recovery handles known upload/deletion records, not untracked provider-side orphan keys.
4. Add malware scanning and deep file parser validation before accepting untrusted files in a production environment.
5. Consider multipart upload for large files; current resumability is limited to a fresh signed URL for a pending single PUT.
6. Already-issued signed URLs are valid until expiry after membership/session revocation. Their configured short TTL is the current revocation bound.
7. `npm audit` reports 10 moderate issues through `minimatch` in the ESLint/TypeScript-ESLint development toolchain, with no high or critical issues. Resolve this with a compatible toolchain update in a separately reviewed dependency change.

## Product/API dependencies

- Server Asset creation and AssetVersion creation are not open in the current API; association is limited to existing versions. This report does not mark those missing APIs as delivered.
- Permanent Asset deletion, archive operations, object download proxy/range requests, and Agent Runtime remain outside current implementation scope.
- Project hard-delete returns conflict while live storage data or uncleaned staging bytes remain. Define an explicit cascade/archive workflow in a future approved contract if product requires project deletion with files.
- No E change was made to frozen A–C4 contracts or applied migrations 001–008.

## Local environment note

The isolated RustFS container and its named test volume are intentionally left running/preserved after verification. Stop it with `npm run storage:test:down` when no longer needed; this command does not remove its volume.
