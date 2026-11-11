# P08.5-C4 Execution State

Updated: 2026-11-11

## Status

**Security closure implemented and tested; product-owner acceptance is pending.** This report follows the running code, not the claimed completion state of earlier phases. The C3 policy/audit foundation remains unchanged; supported business reads and writes use those policies and PostgreSQL repositories.

## Implemented

- Explicit `?mode=server` composition loads a separate Server Mode entry without mounting the Local `ServiceProvider`, `ProjectProvider`, or `RecoveryProvider` graph. Local remains the default and keeps its existing IndexedDB behavior.
- Session registration, login, session restore, logout, project listing/creation, membership management, and project business APIs use the existing C1/C2 APIs.
- Server Mode Project, Canvas, Asset metadata/lifecycle, Task history, Workflow Definition/history, Review reads, and Export record reads/preparation are exposed where backing PostgreSQL repositories exist.
- Authorization uses the C3 role policy, project membership resolver, nested resource resolver, scoped transactions, and append-only security audit service.
- Idempotency receipts cover cloud Project creation, Canvas creation, Workflow Definition creation, and Export record preparation. Revision checks protect Project, Canvas, Asset, and Workflow Definition edits.
- Added real PostgreSQL route fixtures for every currently open Project, Canvas, Asset, Task/TaskRun/Invocation, Workflow Definition/Execution, Review, and Export read route plus supported writes.
- Added cross-project IDOR, role downgrade/write ordering, Session revoke/write ordering, denial-audit and original-row preservation assertions.
- Business resource read and write transactions now lock/revalidate the active C1 Session and active project Membership for their full transaction.
- Independent Chrome verifies Local/Server switching, Viewer and Editor access, immediate role change effects, and Project/Canvas cross-project ID replacement against the real API and PostgreSQL.

## Tested

- `npm test`: 191 passed, 0 failed in each of three consecutive runs.
- `npm run test:postgres`: 7 test files passed against the configured real PostgreSQL test database.
- `npm run test:browser:p085-c4`: independent Chrome passed registration/login/logout, cloud Project creation, Canvas edit, Viewer read/write boundary, Viewer↔Editor role changes, cross-project IDOR denial, refresh restore, and Local Mode switch.
- `npm run typecheck`, `npm run lint`, `npm run build`: passed after closure changes; see regression report.

## Not complete / not covered

- Server Asset creation, Agent Task creation/execution, Workflow execution, Review creation/decisions, file upload/download, binary Export generation, Asset permanent deletion, and Asset version restore are not exposed as successful operations. Runtime/object-store dependencies are absent; supported routes return explicit 501 or are not routed.
- Route tests seed runtime-produced records directly in PostgreSQL for GET coverage. They do not prove creation or execution for Task, Workflow Execution, and Review, whose runtime APIs remain unavailable.
- Chrome does not exhaustively exercise every module UI, session-expiry recovery UX, offline/database outage paths, or every Local IndexedDB lifecycle record.
- No Local-to-Server import or cross-mode synchronization was added.

## Constraints observed

No migration was added or edited; migrations 001–008 remain as found. No Local data was migrated. No commit, push, merge, reset, or Notion operation was performed. PostgreSQL test fixtures were appended by integration tests; databases were not reset.
