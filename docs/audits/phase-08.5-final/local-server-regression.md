# Local / Server Regression

## Local Mode

`npm test` passed four consecutive full-suite runs (205/205 each). The suite includes IndexedDB, Project, Canvas, Asset, Mock Agent, Workflow, Review, Export, and recovery coverage. Independent Chrome confirmed Local/Server switching and Server session/project restoration without invoking migration or copy behavior. The Local Service Graph and IndexedDB schema were not modified by this final integration pass.

## Server Mode

Independent Chrome against the local API and test PostgreSQL passed:

- A: Vite API client to backend health/auth boundary.
- C1: registration, private HttpOnly Session cookie, CSRF rejection, logout revocation.
- C2: session/project/Owner/invitation restoration after page reload.
- C4: cloud Project and Canvas write, Viewer denial, cross-project denial, refresh, mode switch.
- D: queued run pause/resume/cancel and separate retained live-generated Asset navigation.
- E: direct RustFS upload, preview, interrupted-upload refresh/retry, and Local/Server isolation.

The C1 and C2 browser scripts were corrected during this pass: C1 now waits for navigation and avoids assuming Web Crypto `randomUUID` exists in the API document; C2 waits for restored project/member/invitation data instead of using a fixed delay. The application behavior did not need changes for these test-harness fixes.

## Historical baseline issues

The P08.5-B regression reports already record two older failures reproduced on the P08.5-A clean-main baseline: the H1 Schema Upgrade fixture returns `STORAGE_UNAVAILABLE` before reaching Export UI, and P04.5-B04 returns Canvas `REVISION_CONFLICT`. They remain separately tracked and are not attributed to this integration or silently marked as passing. Fresh-profile Export UI and the current Canvas/Asset/Review/Workflow coverage are distinct evidence.
