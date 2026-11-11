# Browser Test Results

All listed browser runs used independent temporary Chrome profiles and local test services, not a production account or production database.

| Run | Result | Real services and observed flow |
|---|---|---|
| `npm run test:browser:p085-a` | Pass | Vite API Client → local backend health/auth |
| `npm run test:browser:p085-c1` | Pass | API registration, Session cookie, CSRF denial, revocation |
| `npm run test:browser:p085-c2` | Pass | PostgreSQL-backed Owner, invitation and session restoration |
| `npm run test:browser:p085-c4` | Pass | Project, Canvas write, Viewer denial, cross-project IDOR, refresh, Local switch |
| `npm run test:browser:p085-d` | Pass | Owner TaskRun controls, recovery, Viewer denial, Local/Server restoration |
| `scripts/p085-d-generated-asset-browser.mjs` | Pass | Reused the existing real-model TaskRun; authorized AssetVersion/Material navigation |
| `npm run test:browser:p085-e` | Pass | Real RustFS upload, preview, interrupted-upload recovery, mode isolation |

The D live-generated Asset flow relies on the retained P08.5-D TokenBox evidence; no live model request was repeated. The separate D runtime browser uses deterministic Mock-labeled tasks. E's browser uses real API, PostgreSQL and RustFS, not a Mock storage provider.

The first final-integration C1/C2 reruns exposed stale browser-harness assumptions (navigation/readiness and missing Web Crypto `randomUUID`). Those scripts were corrected and rerun successfully. An initial retained-D browser rerun also hit the configured login rate limit after multiple failed attempts; the single retry after the rate-limit window passed. No authorization or stored-resource defect was observed from those harness events.
