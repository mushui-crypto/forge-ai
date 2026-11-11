# C4 Concurrency Security Report

## Authorization and membership ordering

Business writes lock the active membership row with `FOR SHARE` in the same PostgreSQL transaction as the resource mutation and audit event. A concurrent role update/removal must wait for a write that already holds that lock. If the membership update commits first, the subsequent write sees the current role/status and is denied. The integration test holds a real membership row lock, begins a role downgrade, completes the already-authorized Editor write, commits the lock, and verifies later writes fail as Viewer.

This gives permission revocation a linearization point at the membership transaction commit: a write that acquired authorization first may finish before revocation; a write ordered after the revocation commit is rejected. The system does not claim cancellation of an already-authorized in-flight transaction.

## Session ordering

Each supported Project business read opens a read transaction, locks and revalidates the authenticated Session row with `FOR SHARE`, holds the active Membership row through scoped reads, and commits before responding. Business writes lock/revalidate Session and Membership in the same transaction as the resource mutation. Logout or session revocation updates the same Session row and serializes against reads and writes. If revocation commits first, the request fails authentication; if a request holds the lock first, its response/commit completes before revocation. This closes the former request-entry-only authorization gap while leaving C1 Session semantics unchanged.

The real PostgreSQL route test holds the active Session row, starts a Canvas create request and logout concurrently, then releases the lock. The in-flight create is either ordered before revocation (201) or after it (401); logout succeeds and every subsequent business request is 401. This verifies serialization without assuming which queued request wins.

## Limits

The API has no multi-step server Agent/Workflow execution or review decision operation in this phase; those operations are explicit capability gaps. Concurrency tests therefore cover the available resource write and membership/session revocation paths, not unavailable runtime operations.
