# Local / Server Mode Report

## Local Mode

- Default entry when `mode` is absent or `mode=local`.
- Keeps `LocalWorkspace` → existing `ServiceProvider` → `ProjectProvider` → `RecoveryProvider` → `ProjectGate` graph.
- Local graph is lazy-loaded, so Server Mode does not mount or import its provider module at runtime.
- Existing IndexedDB structure and business behavior were not migrated or rewritten.

## Server Mode

- Selected explicitly through `/?mode=server`.
- Requires C1 authentication; unauthenticated users see register/login.
- Project list and project detail come from authenticated API calls backed by PostgreSQL.
- Membership UI reuses the existing C2 Membership workspace and server endpoints.
- Development invitation links explicitly open Server Mode and preserve the invitation token through registration/login.
- Role is displayed from the server project list; buttons are conveniences only. API authorization remains authoritative.
- Switching modes navigates between isolated compositions. Logout clears the server session and does not delete Local data.

## Verification and limits

Independent Chrome created and edited cloud projects/resources with multiple users, verified Server Mode role and IDOR decisions, switched to Local Mode, reopened Server Mode, restored the project list, and logged out. The complete `npm test` suite passed (191 tests), including the existing Local service and IndexedDB regression tests. A Chrome fixture-by-fixture IndexedDB data comparison was not performed.
