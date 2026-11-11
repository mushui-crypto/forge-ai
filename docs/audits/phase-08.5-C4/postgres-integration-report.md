# PostgreSQL Integration Report

## Environment

Tests use the pre-existing `DATABASE_URL_TEST` PostgreSQL database via `.env.postgres`. No reset, truncation, or migration was run during this closure. Applied migrations 001–008 remain unchanged. Unique C4 test rows are retained.

## Route coverage

See [postgres-route-test-report.md](./postgres-route-test-report.md) and [api-coverage-matrix.md](./api-coverage-matrix.md). `scripts/p085-c4-business.test.mjs` runs the actual API server and PostgreSQL repositories. It now exercises all currently supported Project/Canvas/Asset/Task/Run/Invocation/Workflow Definition/Execution/Review/Export read routes, supported writes and revision conflicts, export snapshot creation/read, role checks, IDOR and denial audit.

Runtime-produced records for Task/Run/Invocation, Workflow Execution/NodeRun, Review and a base Export are fixture-seeded directly in PostgreSQL because successful creation routes are not available. The Export prepare route is separately exercised through HTTP using a real AssetVersion and material metadata fixture. No mock repository replaces PostgreSQL.

## Repository and security changes

- Scoped route methods continue to use the PostgreSQL repository implementations.
- Business writes lock/revalidate Session and Membership rows inside the resource transaction.
- CanvasObject IDs are checked for both upsert and deletion against the exact Canvas. Embedded Asset, AssetVersion and CanvasObject references are checked against project/parent scope.
- Denial audit extracts the actual `:projectId` route segment; the route test confirms rejection rows are persisted.

## Result

`npm run test:postgres`: 7 test files passed against real PostgreSQL. Full command results are listed in `regression-report.md`.
