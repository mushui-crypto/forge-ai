# P08.5 Integrated Server Mode Report

## End-to-end chain

The accepted D real-provider run is retained as the model evidence: authenticated Server Mode Owner → cloud Project → approved structured plan → `project_context.get` → dependency-aware TokenBox selection → `asset_specification.create` → one real image request → private RustFS object → PostgreSQL Material, AssetVersion, Material Reference, and TaskRun/Invocation provenance. Its image size, bytes, SHA-256, request IDs, and usage are recorded in the D reports. This final pass made no repeat model call.

Independent Chrome reopened the retained TaskRun and AssetVersion through the real Server API/PostgreSQL and displayed its Material snapshot. The final integration also reran E's browser flow using real PostgreSQL and RustFS for registration/login, direct object upload, preview, interrupted upload refresh/retry, and Local/Server isolation. PostgreSQL/RustFS integration tests independently verify object download bytes and hash, authorization, version references, and idempotent completion.

## Domain coverage

| Domain | Integration evidence | Boundary |
|---|---|---|
| Project, Membership, Identity | PostgreSQL role/session routes; C1/C2/C4 Chrome flows | C2 rules remain the accepted matrix |
| Canvas | C4 real-API Chrome write and cross-project denial; PostgreSQL routes | Only opened Server APIs are in scope |
| Asset / AssetVersion / Material | PostgreSQL + RustFS lifecycle/hash/reference tests; E Chrome upload/preview; D live AssetVersion | Production provider is not configured |
| Task / Agent | D real run evidence; PostgreSQL TaskRun/Invocation/recovery tests; D Chrome refresh | Worker is a single API-process loop; no worker service |
| Workflow / Review / Export | Real PostgreSQL business route tests and regression suites | Unsupported execution/write routes remain unimplemented |

## Evidence classification

- **Real model:** P08.5-D retained TokenBox request/usage evidence; not repeated.
- **Real PostgreSQL/RustFS:** `npm run test:postgres` 21/21; includes real object PUT/read/download and hash verification.
- **Real browser/API:** A, C1, C2, C4, D standard and retained live-Asset Chrome, and E independent Chrome scripts passed. All use isolated profiles and local test services.
- **Mock/deterministic:** ordinary runtime/Local regression and controlled browser TaskRun pause/recovery scenarios are explicitly test fixtures; they are not counted as real model calls.

## Not claimed as complete

Production deployment, a managed production S3-compatible provider, background Agent or object-cleanup workers, multi-instance coordination, unexposed APIs, and automated Local-to-Server migration are outside P08.5 and are not represented as passed.
