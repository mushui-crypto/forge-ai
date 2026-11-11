# C4 PostgreSQL Route Test Report

## Environment

The route integration test starts the real Node API against `DATABASE_URL_TEST` and the configured PostgreSQL test database. Repositories are PostgreSQL implementations; fixtures are inserted into PostgreSQL with project and parent foreign keys. The test does not reset or truncate the database. It creates uniquely named test users, projects, and resource rows.

## Verified routes

- Project list, creation/idempotent replay, detail, and member list.
- Canvas create, detail, object upsert, revision conflict, and foreign CanvasObject upsert/delete attempts.
- Asset list/detail/version list, metadata update, soft delete, and restore.
- Task list/detail, TaskRun detail, and Task invocation list.
- Workflow Definition create/list/update and stale revision conflict; Workflow Execution list/detail with embedded NodeRun.
- Review list/detail including action history and Export list/detail including revision history.
- Export prepare through the API from a real AssetVersion plus PostgreSQL material metadata, then retrieve and verify the Asset/Version source snapshot.
- Unauthenticated and expired/revoked session write rejection.

The test seeds Task/Run/Invocation, Workflow Execution/NodeRun, Review, and a base Export record directly in PostgreSQL because their successful creation APIs are not exposed. It then exercises their actual HTTP read routes. This verifies persistence and authorization reads, not an unavailable runtime's create behavior. Asset and AssetVersion/material fixtures use real PostgreSQL rows; Export prepare is an actual tested route.

## Explicitly unavailable

Task creation/execution, Workflow Execution creation, Review creation/decisions, file transfer, binary Export generation, Asset permanent deletion, and Asset version restoration remain unavailable or unimplemented. They are not reported as passing route tests. AssetVersion, CanvasObject, AgentInvocation, and NodeRun have no standalone resource-ID routes; their available parent/list routes are tested for project scoping and foreign IDs in nested mutations are rejected.

## Result

`node --experimental-strip-types --test scripts/p085-c4-business.test.mjs`: passed against the configured PostgreSQL test database after adding route fixtures. The complete regression commands are recorded in `regression-report.md` after the final run.
