# Unresolved Issues

## Not implemented / unavailable

- Task creation/execution/retry/cancel requires the server Agent Runtime/Worker, which is outside this phase.
- Asset creation is not exposed as a server endpoint in the current C4 routes.
- Workflow execution creation and Review create/decision orchestration are not exposed as successful Server Mode operations.
- Binary Export generation and file upload/download require object storage. No mock binary is returned.
- Asset permanent deletion and AssetVersion restoration are not exposed.
- Canvas history snapshot reads and standalone CanvasObject, AssetVersion, AgentInvocation, and NodeRun ID routes are not exposed.

## Verification limits

- C4 PG route tests seed runtime-produced records in PostgreSQL, then verify the actual supported HTTP reads and authorization. They do not claim unavailable Task/Workflow/Review runtime operations pass.
- Arbitrary malicious historical snapshot writes and binary-download IDOR cannot be exercised through APIs that do not exist. The available Export prepare/read flow is tested with a real AssetVersion and server material metadata; repository validation rejects cross-project source references on supported writes.
- Browser validation covers Project/Canvas, Viewer/Editor role boundaries, role-change immediacy, Project/Canvas ID substitution, session logout, mode switch, and refresh. It does not exhaustively test every module UI, session-expiry recovery UX, outage handling, or every Local IndexedDB record lifecycle.
- API client dropped-response retry/idempotent replay is unit-tested for key preservation; an actual network response-drop fault was not induced in this closure.

## Architecture and data

- No schema migration was needed. Applied migrations 001–008 remain unchanged.
- Fixtures use unique IDs in the configured PostgreSQL test database. No database reset, truncation, user-data migration, or production-data operation was performed.
- No commit, push, merge, reset, Notion, D/E, or P09 work was performed.
