# Material Lifecycle Report

## State model

The existing Local Material contract is preserved. Server Material records retain the contract's `state: pinned` and add server storage states: `verified`, `referenced`, `deletion_pending`, and `deleted`. Upload session states are `pending`, `verifying`, `completed`, `cancelled`, and `expired`. They are separate because upload transport state is not Asset lifecycle state.

## Transitions

1. Upload request creates a project/actor-scoped `pending` session and opaque staging key.
2. Completion checks actual stored bytes, size, extension/MIME/signature, and SHA-256. It copies bytes to a final opaque key and inserts metadata as `verified`.
3. AssetVersion association freezes a snapshot and changes the current Material metadata to `referenced`. Reusing the same Material for another version is supported.
4. Delete checks the reference count from authoritative AssetVersion relations and existing Material references. Referenced materials receive 409. Unreferenced deletion becomes `deletion_pending` with a persistent job before the object is removed.
5. Successful deletion updates the retained metadata to `deleted` and closes the job. Failure keeps the job retryable and the item unavailable for download.

## Recovery and integrity

Tested recovery includes idempotent completion and delete retry after object storage outage. Upload staging cleanup is idempotent and only uses keys recorded in the session. Metadata and history remain after object removal. Migration 010 blocks project hard-delete while live storage objects or uncleaned upload keys exist.

## Limits

There is no scheduled worker, global object inventory reconciliation, or automated orphan discovery. The explicit endpoints can recover known upload/session and deletion records. Arbitrary provider-side orphan objects without corresponding PostgreSQL rows require future reconciliation tooling. Project archive is not introduced in E.
