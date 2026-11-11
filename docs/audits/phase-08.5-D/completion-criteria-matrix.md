# P08.5-D Completion Criteria Matrix

This matrix audits the ten D closure criteria from the phase request against current test/runtime evidence. “Implemented” does not imply live TokenBox acceptance.

| # | D completion criterion | Assessment | Current evidence and remaining gap |
|---|---|---|---|
| 1 | Server Mode can call a real model | **Live accepted** | Real `gpt-5.6-terra` structured planner and dependency-aware next-step calls succeeded; returned request IDs and usage are persisted. Billing for the accepted calls was not checked in TokenBox UI. See [provider report](./model-invocation-report.md). |
| 2 | Agent can call at least two real tools | **Live accepted** | The real plan selected `project_context.get` followed by `asset_specification.create`; both executed successfully through scoped Server Domain Services, with the next-step decision validated and persisted. See [Tool Registry report](./tool-registry-report.md). |
| 3 | TaskRun and Invocation persist | **Verified** | PostgreSQL route/worker tests persist confirmed runs, per-step states, Model/Tool Invocations, and result summaries. See [PostgreSQL Integration report](./postgres-integration-report.md). |
| 4 | Worker processes and recovers tasks | **Verified for queue competition and single-process recovery semantics** | PostgreSQL claim races, leases, heartbeat, requeue before execution, continuation after a committed tool-step checkpoint, expiry-to-`outcome_unknown` after ambiguous work, and shutdown draining are covered. Ambiguous provider work is never automatically replayed. The API server owns an in-process polling loop; production multi-instance load and operational limits are not accepted. See [Worker Recovery report](./worker-recovery-report.md). |
| 5 | Real generated output uploads to object storage | **Live accepted** | One real `gpt-image-2.6` PNG was written to RustFS, then re-read and verified as 1024×1024, 1,387,090 bytes, with matching database/object SHA-256. |
| 6 | Formal Asset and AssetVersion can be created | **Live accepted** | The generated Material is linked to a formal AssetVersion with an immutable Task/TaskRun source snapshot; independent Chrome opened the AssetVersion and displayed the linked PNG Material. |
| 7 | Page refresh restores task status | **Verified** | Independent Chrome reloads while a TaskRun is paused, restores its plan/run/control state from the real API/PostgreSQL, resumes, and observes completion. See [Browser Test Results](./browser-test-results.md). |
| 8 | Cross-project and unauthorized access is denied | **Verified for exercised routes/tools** | PostgreSQL tests reject project/task/run/asset/version ID substitutions, cross-parent AssetVersion IDs, Viewer writes, role/session revocation races, and a worker tool with a foreign Canvas ID. This is not an exhaustive test of every future tool/API. See [Authorization Security report](./authorization-security-report.md). |
| 9 | Local Mode has no regression | **Verified within current suite and browser scenarios** | `npm test` includes Local IndexedDB/Canvas/Asset/Mock Agent/Workflow/Review/Export regression coverage; Chrome switches Local/Server and restores server state. See [Regression report](./regression-report.md). |
| 10 | Tests, typecheck, lint and production build pass | **Verified** | Final run: `npm test` 205/205; `npm run test:postgres` 21/21; `npm run test:browser:p085-d` passed; live-generated-asset Chrome passed; typecheck, lint, and production build passed. See [Regression report](./regression-report.md). |

## Closure decision

D is **READY FOR PRODUCT ACCEPTANCE**. All ten listed criteria have evidence within their stated scope. Accepted-call billing remains unverified in TokenBox's usage UI and is clearly reported as unknown; no catalog-price estimate is presented as actual cost. The additive Server-only tool extension is approved and implemented under [ADR-002](../../architecture/phase-08.5/ADR-002-SERVER-AGENT-TOOL-EXTENSIONS.md).
