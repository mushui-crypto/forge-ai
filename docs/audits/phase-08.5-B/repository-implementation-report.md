# Repository Implementation Report — Final

## Existing implementations retained

`server/src/persistence/postgres.ts` provides `pg` Pool configuration, transaction handling, migration execution, PostgreSQL error mapping, and `createPostgresRepositories()`. Existing IndexedDB repositories, Service Graph and Local Mode remain unchanged.

## PostgreSQL Repository coverage

- **Project/Context/Canvas:** Existing core foundation from P08.5-B initial work.
- **Asset/AssetVersion:** Version snapshots retained; permanent delete stores versions in a tombstone before removing the active aggregate.
- **Task/TaskRun/AgentInvocation:** Foundation writes and query paths retained.
- **Material metadata/reference:** Metadata and references only; Blob bytes stay local.
- **Workflow:** Definition revisions are separately retained and readable by `(project_id, id, revision)`. Execution stores immutable definition/context snapshots, optimistic storage revision and NodeRun rows in one transaction. Workflow start/transition operations preserve idempotency keys, payload hashes and state transitions. Definitions can be archived without deleting versions or historical executions.
- **Review:** Review has optimistic revision control. Approval actions and open/decision operations retain complete JSON records with per-Project idempotency. Active Reviews cannot be archived; terminal Reviews remain readable after archive and disappear from list results.
- **Export:** Export state transitions append immutable revision snapshots, including source asset/version/review/canvas references and file metadata. Ready/failed records can be archived while history remains readable. Blob bytes are intentionally excluded.
- **Journal/Receipt:** Existing transactional receipt/idempotency behavior retained.

## Transaction and concurrency model

Multi-table writes run through the same `TransactionContext`. Definition head plus revision, Execution plus NodeRuns, Review plus actions, and Export head plus revision history commit or roll back together. Revision predicates and `FOR UPDATE` serialize concurrent updates; duplicate operation/action idempotency keys replay only when their immutable payload matches. Cross-Project reads are always scoped; composite foreign keys enforce ownership where records have live aggregate relationships.

## Compatibility boundary

The frontend IndexedDB implementations are concrete factories over `DatabaseManager`, locks, `WriteBatch`, and `AsyncResult`; the repository folder does not define a shared storage-neutral port. The new server repositories reuse the existing domain types and state vocabulary, but they are server APIs and are not drop-in replacements for `createWorkflowRepository`, `createReviewRepository`, or `createExportRepository`. No Facade/Service Graph was switched. ADR-001 records this contract gap and the required future port decision.

## Still outside this completion

This does not convert the entire browser Service Graph to PostgreSQL, migrate local data, or implement server Agent Runtime/Job Manager. PostgreSQL API handlers are not yet wired to these repositories. `game_specifications`, AgentPlan detail, Workflow/Review/Export domain validation beyond repository consistency checks, and database-backed file serving remain partial or schema-only. The PostgreSQL adapters must not be treated as production-ready service replacements before API/authentication and explicit boundary work.
