# Server API Implementation Report

## Implemented

The business router authenticates C1 sessions, derives the actor from the session, validates CSRF on mutations, resolves project membership and C3 permissions, scopes nested resources, and delegates supported writes through a PostgreSQL transaction. Domain payloads reuse `src/infrastructure/repository/domain.ts` types. Failures preserve 401/404/409/422 classes; unavailable runtime operations return 501 instead of fabricated success.

Implemented route detail is in [API Coverage Matrix](./api-coverage-matrix.md).

## Available capabilities

- Projects: list/create through C2; scoped detail/context read and revision-controlled settings update through C4.
- Canvas: list/create/detail and revision-controlled object upsert/delete. Canvas object IDs are checked against exact project/document ownership; newly generated IDs may be created.
- Assets: list/detail/version reads, metadata update, soft delete, restore. The Server Mode UI exposes metadata editing and trash/restore for stored Assets. Binary/material upload, version restore, and permanent deletion are not exposed.
- Tasks: task/run/invocation history reads. Task creation/execution is unavailable because the server Agent Runtime is not implemented.
- Workflow: definition create/update and execution history reads. Server Mode supports creating Definitions and editing their names while preserving the stored node/edge payload. Server execution is unavailable.
- Review: list/detail reads. Review write/orchestration remains unavailable.
- Export: history/detail reads and a `prepared` record with source snapshot. Server Mode can prepare a record from selected current Asset versions. Binary generation/download is unavailable without object storage.
- Membership: existing C2 endpoints remain the source of project members, invitations, roles, and ownership operations.

## Reliability behavior

Cloud project, Canvas, Workflow Definition, and Export creation use stable `Idempotency-Key` values and PostgreSQL receipts. The browser API client reuses a key after retryable transport failures for the same method/path/body. Optimistic revisions reject stale edits. Membership rows are held with `FOR SHARE` during project writes so revocation cannot race through an in-flight mutation.

## Untested route families

Most Asset, Review, and Export paths have not yet been exercised end-to-end with representative real domain fixtures. See the matrix and unresolved issues.
