# Regression Report

2026-11-11 final verification after the live-acceptance fixes and Invocation provenance update: `npm test` 205/205; `npm run test:postgres` 21/21 against PostgreSQL and RustFS; `npm run test:browser:p085-d` passed; independent live-generated-asset Chrome flow passed; `npm run typecheck`, `npm run lint`, and `npm run build` passed. The focused generated-asset PostgreSQL test confirmed exact Prompt and generation settings persistence against the provider request. Full outputs were inspected for exit status and pass counts.

- Reverified on 2026-11-11 in the current working tree: all commands below completed successfully.
- Latest after P08 Orchestration parity and recovery changes: `npm test` 200 passed, 0 failed, including existing Local IndexedDB/Canvas/Asset/Agent Mock/Workflow/Review/Export tests.
- Latest `npm run test:postgres`: 16 passed, 0 failed using configured PostgreSQL and RustFS; the suite includes next-step persistence, output feedback, decision reuse after restart, and image-plus-decision lease recovery.
- `npm run typecheck`: passed.
- `npm run lint`: passed.
- `npm run build`: passed.
- `npm run test:browser:p085-d`: latest run passed independent Chrome against the real API and PostgreSQL for registration, cloud project creation, task creation, explicit Mock plan review, confirmation, worker completion, task-history restoration, elapsed-time display, pause at a persisted tool boundary, full page reload of the paused run, resume/continuation, queued-run cancellation, Local/Server restoration, Viewer invitation/acceptance, and Viewer task-write denial. The generated AssetVersion navigation control is present but was not exercised because the Mock task does not create an asset. No Local data migration or Local service-graph/schema changes were made.
- The same browser flow verifies persisted execution elapsed time on completion, restoration after navigation back to Server Mode, and containment in a 375px viewport.
- The PostgreSQL Agent API test verifies cancelled/failed TaskRuns do not leave pending TaskSteps behind.
- The same PostgreSQL test verifies in-flight tool writes serialize with simultaneous Session revocation and Membership downgrade, and that the next tool step is denied.
- The PostgreSQL Agent API test pauses a claimed job at a step boundary, resumes it through the API, and verifies successful completion.
- P08 Orchestration parity is covered through the real PostgreSQL worker path with an injected decision provider: previous Tool results constrain the next candidate, parameters are schema-checked, the Model Invocation's request ID/usage persist, a committed decision is reused after restart, and a checkpoint containing an Asset image Invocation remains safely recoverable.
- Final checks after P08 Orchestration parity: `npm test` 200/200, `npm run test:postgres` 16/16, typecheck, lint, production build, and independent Chrome `test:browser:p085-d` passed.
- PostgreSQL lifecycle coverage stops a Worker during an active recovery poll, waits for it to settle, verifies it does not claim the queued job, and confirms the job remains available for another process. Server shutdown waits for active Worker work before closing its owned Pool.
- After the Worker shutdown change, `npm run test:postgres` passed 15/15; `npm test` passed 199/199; typecheck, lint, build and independent Chrome `test:browser:p085-d` passed.
- A fake-provider PostgreSQL test pauses during an in-flight image request and verifies `outcome_unknown` persistence plus HTTP 409 on unsafe resume; no TokenBox request is made.
- A real PostgreSQL/API control test pauses during the structured next-step decision after one committed Tool result, verifies that the next tool does not run, the model Invocation is `outcome_unknown`, and resume returns 409.
- PostgreSQL fault injection after structured/image provider response but before Invocation commit verifies request metadata is retained as `outcome_unknown`, provider requests are not replayed, and tools do not run on an uncertain image result.
- Real PostgreSQL/RustFS fault injection across object inspection, metadata/version transaction rollback, and orphan-marker cleanup verifies bytes and durable recovery intent are preserved.
- PostgreSQL worker integration executes a schema-valid Canvas text creation tool and verifies the scoped Canvas object and Invocation persist. The test injects the step into stored plan data, so it validates the executor path rather than planner selection.
- A two-user/two-project worker test substitutes a foreign Canvas ID and verifies failed execution with no write to the other project.
- A confirmed task whose Membership is changed to Viewer before worker claim fails before any Invocation is written.
- Real PostgreSQL planner tests reject a model-produced unregistered SQL tool and an otherwise valid Canvas write containing a model-supplied Project ID; neither produces persisted executable plan detail.
- Real PostgreSQL worker fault injection after a Canvas domain mutation but before TaskRun persistence confirms all tool-side changes and success records roll back together, followed by consistent failed run/step state.
- Real PostgreSQL/RustFS API tests verify append AssetVersion behavior, immutable source/specification/material snapshots, idempotency, and a single winner when concurrent requests use the same expected revision.
- Two-user PostgreSQL routes reject Project A Task, TaskRun, Asset, and AssetVersion IDs under Project B, and reject a Project A Asset parent paired with a sibling AssetVersion ID.
- The append-version route rejects both Viewer writes and Project B attempts to use Project A's Asset and Material IDs.
- On 2026-11-11, the Asset route integration test added metadata edit/revision-conflict checks and standalone Material Reference create/read checks, including Viewer and cross-project denial; the updated PostgreSQL suite passed 15/15 and `npm test` passed 199/199.
- On 2026-11-11, Worker lease recovery tests verified safe pre-execution requeue, safe continuation after a committed Tool step, and `outcome_unknown` for a pending model request; full PostgreSQL (15/15), `npm test` (199/199), typecheck, lint, production build, and independent Chrome browser verification passed afterward.

A prior full-suite run exposed an existing permanent-delete test conflict with the new AssetVersion immutability trigger. Migration 015 now permits deletion only after a matching tombstone snapshot exists. A stale C4 assertion expecting Task API status 501 was updated to the new implemented 201 Task-create contract. Final full-suite and PostgreSQL runs pass after these updates.
