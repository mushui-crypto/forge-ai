# API Coverage Matrix

“Tested” means a direct test exists; it does not imply every request/response field and failure mode was exercised. `PG` means the PostgreSQL Repository set. Membership endpoints are implemented in the existing C2 service.

| API path | Method | Domain / Repository | Auth | Role permission | Project/resource scope | Evidence | Status |
|---|---|---|---|---|---|---|---|
| `/api/v1/auth/register` | POST | Identity / IdentityService | No session; Origin required | Registration config | n/a | C1 and Chrome C4 | Implemented |
| `/api/v1/auth/login` | POST | Identity / IdentityService | No session; Origin required | Registered user | n/a | C1; Chrome uses registration flow | Implemented |
| `/api/v1/auth/me` | GET | Identity / IdentityService | C1 session | Any active session | n/a | C1; Chrome restore | Implemented |
| `/api/v1/auth/logout` | POST | Identity / IdentityService | C1 session + CSRF | Session owner | n/a | C1; Chrome C4 | Implemented |
| `/api/v1/projects` | GET | Project / MembershipService | C1 session | Active memberships only | Query filtered by actor membership | C2; Chrome C4 | Implemented |
| `/api/v1/projects` | POST | Project + Owner Membership / MembershipService | C1 session + CSRF | Authenticated user | Atomic Project/Context/Owner; idempotency receipt when key supplied | C2; C4 replay test | Implemented |
| `/api/v1/projects/:projectId` | GET | Project / PG projects + contexts | C1 session | `project.read` | Membership check; project/context IDs scoped | C4 real PG integration | Implemented; tested |
| `/api/v1/projects/:projectId` | PATCH | Project / PG projects + contexts | C1 session + CSRF + key | Owner/Admin `project.settings.write` | Membership held through transaction; revision checked | C4 Admin test | Implemented |
| `/api/v1/projects/:projectId` | DELETE | Project / MembershipService | C1 session + CSRF | Owner; transfer-history restriction | C2 ownership checks | C2 integration | Implemented |
| `/api/v1/projects/:projectId/context` | GET | Context / PG contexts | C1 session | `project.read` | Project membership + scoped context | Not directly tested in C4 | Implemented |
| `/api/v1/projects/:projectId/members` | GET | Membership / MembershipService | C1 session | Active project member | Project-scoped | C2 integration/browser | Implemented |
| `/api/v1/projects/:projectId/members/invitations` | GET | Invitation / MembershipService | C1 session | Owner/Admin according to C2 contract | Project-scoped | C2 integration/browser | Implemented |
| `/api/v1/projects/:projectId/members/invitations` | POST | Invitation / MembershipService | C1 session + CSRF | Owner/Admin; invited role excludes Owner | Project/email-bound; token hash only | C2 integration | Implemented |
| `/api/v1/projects/:projectId/members/invitations/:invitationId` | DELETE | Invitation / MembershipService | C1 session + CSRF | C2 manager rule | Project + invitation ID | C2 integration | Implemented |
| `/api/v1/projects/:projectId/members/invitations/:invitationId/resend` | POST | Invitation / MembershipService | C1 session + CSRF | C2 manager rule | Project + invitation ID | C2 integration | Implemented |
| `/api/v1/invitations/accept` | POST | Invitation / MembershipService | C1 session + CSRF | Matching verified email | Token resolves one invitation/project | C2 integration | Implemented |
| `/api/v1/invitations/decline` | POST | Invitation / MembershipService | C1 session + CSRF | Matching verified email | Token resolves one invitation/project | C2 integration | Implemented |
| `/api/v1/projects/:projectId/members/:membershipId/role` | PATCH | Membership / MembershipService | C1 session + CSRF | C2 Owner/Admin boundary | Membership ID under project | C2 integration | Implemented |
| `/api/v1/projects/:projectId/members/:membershipId` | DELETE | Membership / MembershipService | C1 session + CSRF | C2 Owner/Admin boundary | Membership ID under project | C2 integration | Implemented |
| `/api/v1/projects/:projectId/members/me` | DELETE | Membership / MembershipService | C1 session + CSRF | Active member; Owner must transfer first | Actor-derived membership | C2 integration | Implemented |
| `/api/v1/projects/:projectId/ownership/transfer` | POST | Ownership / MembershipService | C1 session + CSRF | Owner | Membership ID under project; atomic transaction | C2 integration | Implemented |
| `/api/v1/projects/:projectId/ownership/history` | GET | Ownership / MembershipService | C1 session | C2 member rule | Project-scoped | C2 integration | Implemented |
| `/api/v1/projects/:projectId/canvases` | GET | Canvas / PG canvases | C1 session | `canvas.read` | Project membership | C4 integration + Chrome | Implemented |
| `/api/v1/projects/:projectId/canvases` | POST | Canvas / PG canvases + receipts | C1 session + CSRF + key | `canvas.write` | Project scope | C4 integration + Chrome | Implemented |
| `/api/v1/projects/:projectId/canvases/:canvasId` | GET | Canvas / PG canvases | C1 session | `canvas.read` | Canvas must belong to project | C4 real PG integration | Implemented; tested |
| `/api/v1/projects/:projectId/canvases/:canvasId` | PATCH | Canvas/Object / PG canvases | C1 session + CSRF + key | `canvas.write` | Canvas, object IDs, Asset/Version refs scoped; revision checked | C4 Owner/Editor/Viewer/IDOR tests + Chrome | Implemented |
| `/api/v1/projects/:projectId/assets` | GET | Asset / PG assets | C1 session | `asset.read` | Project scope | C4 real PG route fixtures, positive CRUD lifecycle + cross-project IDOR | Implemented; tested |
| `/api/v1/projects/:projectId/assets/:assetId` | GET | Asset / PG assets + versions | C1 session | `asset.read` | Asset under project | C4 real PG route fixtures, positive CRUD lifecycle + cross-project IDOR | Implemented; tested |
| `/api/v1/projects/:projectId/assets/:assetId/versions` | GET | AssetVersion / PG assets | C1 session | `asset.read` | Asset under project; versions queried under asset | C4 real PG route fixtures, positive CRUD lifecycle + cross-project IDOR | Implemented; tested |
| `/api/v1/projects/:projectId/assets/:assetId` | PATCH | Asset metadata / PG assets | C1 session + CSRF + key | `asset.write` | Asset under project; optimistic revision | C4 real PG route fixtures, positive CRUD lifecycle + cross-project IDOR | Implemented; tested |
| `/api/v1/projects/:projectId/assets/:assetId` | DELETE | Asset soft delete / PG assets | C1 session + CSRF + key | `asset.delete` | Asset under project; revision | C4 real PG route fixtures, positive CRUD lifecycle + cross-project IDOR | Implemented; tested |
| `/api/v1/projects/:projectId/assets/:assetId/restore` | POST | Asset restore / PG assets | C1 session + CSRF + key | `asset.write` | Asset under project; revision | C4 real PG route fixtures, positive CRUD lifecycle + cross-project IDOR | Implemented; tested |
| `/api/v1/projects/:projectId/tasks` | GET | Task / PG tasks | C1 session | `agent.read` | Project scope | C4 real PG seeded Task/Run/Invocation routes + IDOR scope | Implemented; tested |
| `/api/v1/projects/:projectId/tasks/:taskId` | GET | Task + Runs / PG tasks | C1 session | `agent.read` | Task under project | C4 real PG seeded Task/Run/Invocation routes + IDOR scope | Implemented; tested |
| `/api/v1/projects/:projectId/tasks/:taskId/invocations` | GET | Invocation / PG invocations | C1 session | `agent.read` | Parent Task under project; list query scoped | C4 real PG seeded Task/Run/Invocation routes + IDOR scope | Implemented; tested |
| `/api/v1/projects/:projectId/runs/:runId` | GET | TaskRun / PG tasks | C1 session | `agent.read` | Run under project | C4 real PG TaskRun fixture + direct route and IDOR | Implemented; tested |
| `/api/v1/projects/:projectId/tasks` | POST | Task execution | C1 session + CSRF | `agent.execute` | Project membership | C4 asserts explicit 501 | Unavailable; no server Agent Runtime |
| `/api/v1/projects/:projectId/workflows/definitions` | GET | Workflow Definition / PG workflows | C1 session | `workflow.read` | Project scope | C4 real PG integration | Implemented; tested |
| `/api/v1/projects/:projectId/workflows/definitions` | POST | Workflow Definition / PG workflows + receipts | C1 session + CSRF + key | `workflow.write` | Project scope; idempotent | C4 integration replay test | Implemented |
| `/api/v1/projects/:projectId/workflows/definitions/:definitionId` | PATCH | Workflow Definition / PG workflows | C1 session + CSRF + key | `workflow.write` | Definition under project; revision checked | C4 real PG integration | Implemented; tested |
| `/api/v1/projects/:projectId/workflows/executions` | GET | WorkflowExecution / PG workflows | C1 session | `workflow.read` | Project scope | C4 real PG seeded WorkflowExecution/NodeRun routes + IDOR scope | Implemented; tested |
| `/api/v1/projects/:projectId/workflows/executions/:executionId` | GET | Execution + NodeRuns / PG workflows | C1 session | `workflow.read` | Execution under project | C4 real PG seeded WorkflowExecution/NodeRun routes + IDOR scope | Implemented; tested |
| `/api/v1/projects/:projectId/workflows/executions` | POST | Workflow execution | C1 session + CSRF | `workflow.execute` | Project scope | Explicit 501 branch; not in PG test | Unavailable; no server Runtime |
| `/api/v1/projects/:projectId/reviews` | GET | Review / PG reviews | C1 session | `review.read` | Project scope | C4 real PG seeded Review routes + IDOR scope | Implemented; tested |
| `/api/v1/projects/:projectId/reviews/:reviewId` | GET | Review / PG reviews | C1 session | `review.read` | Review under project | C4 real PG seeded Review routes + IDOR scope | Implemented; tested |
| `/api/v1/projects/:projectId/reviews` | POST | Review creation | C1 session + CSRF | `review.create` | Project scope | Explicit 501 branch | Unavailable; orchestration required |
| `/api/v1/projects/:projectId/reviews/:reviewId/decision` | POST | Review decision | C1 session + CSRF | `review.decide` | Review under project | Explicit 501 branch | Unavailable; orchestration required |
| `/api/v1/projects/:projectId/exports` | GET | Export / PG exports | C1 session | `export.read` | Project scope | C4 real PG seeded Export routes + IDOR scope | Implemented; tested |
| `/api/v1/projects/:projectId/exports` | POST | Export snapshot / PG exports + receipts | C1 session + CSRF + key | `export.create` | Every source Asset/Version under project | C4 real PG AssetVersion/material source snapshot prepared and retrieved | Implemented; tested |
| `/api/v1/projects/:projectId/exports/:exportId` | GET | Export + revision history / PG exports | C1 session | `export.read` | Export under project | C4 real PG seeded Export routes + IDOR scope | Implemented; tested |
| `/api/v1/projects/:projectId/exports/:exportId/download` | GET | Binary file | C1 session | `export.download` | Export under project | Explicit 501 branch | Unavailable; no object storage |
| `/api/v1/projects/:projectId/exports/:exportId/generate` | POST | Binary generation | C1 session + CSRF | `export.create` | Export under project | Explicit 501 branch | Unavailable; no object storage |

The server business router does not expose Asset creation, permanent Asset deletion, AssetVersion restore, Canvas history snapshots, file upload/download, or Worker execution endpoints in this phase.


## Closure notes (2026-11-11)

- C4 route test now exercises real PostgreSQL rows for each open Project, Canvas, Asset, Task/TaskRun/Invocation, Workflow Definition/Execution, Review, and Export read route, plus open resource writes and revision conflicts. See [postgres-route-test-report.md](./postgres-route-test-report.md).
- Standalone routes do not exist for CanvasObject, AssetVersion, AgentInvocation, or NodeRun IDs. The available parent/list route and nested mutation boundaries are tested; no unsupported endpoint is claimed.
- Object-storage, binary Export, Agent Runtime, Workflow Execution creation, and Review write capabilities remain unavailable. Explicit 501/absent endpoints are not counted as passed functionality.
