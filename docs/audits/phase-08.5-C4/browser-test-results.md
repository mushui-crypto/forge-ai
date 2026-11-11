# Browser Test Results

## Environment

An independent headless Google Chrome process with a temporary browser profile, separate from the app's existing browser state, ran against Vite plus the real PostgreSQL test database.

Command: `npm run test:browser:p085-c4`

## Passed

- Server Mode sign-in screen shown while unauthenticated.
- Registration form submitted through the Server Mode UI; C1 session restored from the returned HttpOnly cookie.
- Cloud Project created through the UI and present in the PostgreSQL-backed project selector.
- Canvas created through the UI; a text object was written and returned in the Server Mode view.
- With User A's browser Session, registered User B as a second Owner and created an independent PostgreSQL Project/Canvas; User A's Project and Canvas ID substitutions returned 404.
- Registered User C, accepted a Viewer invitation, confirmed Canvas read succeeds and Canvas write is rejected, promoted the same member to Editor and confirmed write succeeds, then downgraded to Viewer and confirmed the next write is immediately rejected.
- Switched to Local Mode; reopened Server Mode and restored the same session/project.
- Logout returned to the unauthenticated screen.

## Limits

Role boundary and cross-project checks use real browser-origin API requests through the independent Chrome page and real PostgreSQL; the actual account/project/Canvas UI flow is exercised in the same browser. Asset/Review/Export UI flows, Session expiry recovery, offline/database outage behavior, and Local IndexedDB fixture-by-fixture comparison were not performed. No screenshot claim is made for pages outside this flow.
