# Browser Test Results

## Environment

Independent headless Google Chrome profile, separately launched Vite and API processes, dedicated PostgreSQL test database, and local RustFS. No mock API, Repository, or storage provider was used for the browser workflow.

## Passed flow

1. Register and log in to Server Mode.
2. Create a cloud Project; Owner role appears from the API.
3. Open the Assets panel and upload a real 1×1 PNG through the signed PUT URL to RustFS.
4. Complete server-side inspection and see the PostgreSQL-backed Material row.
5. Obtain an authorized preview URL and render the actual image.
6. Refresh, restore the session and project, reopen Assets, and see the same Material.
7. Block the object-store PUT in Chrome, observe an upload interruption, refresh, confirm the pending upload session is restored, reselect the same file and complete it with a fresh signed URL.
8. Switch to Local Mode and back; the Server Mode project and Materials remain server-scoped.
9. No uncaught Chrome runtime exception occurred. The only observed network failure was the deliberately blocked upload PUT used to exercise recovery.

The screenshot is [browser-storage-workspace.png](./browser-storage-workspace.png).

## Not covered by this browser run

Viewer UI denial, cross-project ID replacement, and role change immediacy were exercised in PostgreSQL/API authorization suites rather than this browser sequence. The browser run used a fresh isolated profile and did not inspect the user's pre-existing IndexedDB records. Mobile Safari/Firefox and production hosting origins were not tested.
