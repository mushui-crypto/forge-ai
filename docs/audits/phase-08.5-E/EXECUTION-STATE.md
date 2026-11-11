# P08.5-E Execution State

Status: implementation and test pass complete; awaiting product owner acceptance.

## Implemented

- Server-only S3-compatible provider port and AWS S3 SDK adapter, with private bucket access, bucket CORS, short-lived upload/download URLs, server-side integrity inspection, and opaque storage keys.
- Project-scoped upload sessions, direct upload, byte/hash verification, idempotent completion, cancellation, resumable signing for an uncompleted single PUT, explicit cleanup, and retryable object deletion records.
- PostgreSQL Material metadata and immutable AssetVersion-to-Material snapshots. Multiple AssetVersions can refer to the same material.
- Authorized list/detail/preview/download/delete and version association routes; a minimal Server Mode material panel with progress, retry, preview, download, delete confirmation, and version association.
- Additional migrations 009 and 010 only. Applied migrations 001–008 were not changed.

## Verified

- Real PostgreSQL and RustFS route suite: 8 tests passed, 0 failed. It uploads real object bytes, verifies SHA-256 and metadata, exercises access boundaries, reference protection, failure recovery, and URL expiry.
- Independent headless Chrome against the real API, PostgreSQL test database, and RustFS: register/login, cloud project creation, direct image upload, preview, simulated network interruption, refresh restoration and upload retry, and Local/Server switching passed.
- `npm test`: 192 tests passed on each of 3 runs. `npm run test:postgres`: 8 tests passed. Typecheck, lint, and production build passed.
- No database reset. Tests used `DATABASE_URL_TEST` and local-only S3 test credentials. No commit, push, or merge.

## Not implemented or not claimed as passed

- S3 multipart/chunked upload; the implemented resume path obtains a fresh signed URL for an unfinished single PUT.
- Scheduled expiry cleanup, background worker, global object inventory reconciliation, object-store lifecycle automation, production provider provisioning, or production credential validation.
- Agent Runtime, Asset creation/version creation APIs, and frozen Asset permanent-delete behavior. A material can be associated with existing AssetVersion records only.
- Exhaustive device/browser matrix or inspection of pre-existing user IndexedDB contents. Existing Local Mode tests passed; the browser run confirmed mode switching without migration.

See [unresolved-issues.md](./unresolved-issues.md) for release constraints.
