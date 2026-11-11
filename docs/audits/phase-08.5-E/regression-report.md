# Regression Report

## Commands and results

| Check | Result |
|---|---|
| `npm test` | 192 passed, 0 failed; repeated 3 times |
| `npm run test:postgres` | 8 passed, 0 failed; real PostgreSQL suite includes RustFS E coverage |
| `npm run test:browser:p085-e` | Passed independent Chrome + real API/PostgreSQL/RustFS upload, preview, interruption recovery, and mode-switch flow |
| `npm run typecheck` | Passed |
| `npm run lint` | Passed |
| `npm run build` | Passed; Vite production bundle generated |

## Local/Server boundary

The browser test confirmed explicit Local/Server navigation and that the server project and uploaded Material were still available after switching back. Existing Local Mode is still bound to the existing IndexedDB MaterialStorage and Service Graph; no migration or data copy code was introduced. The full existing test suite passed on all three runs.

The isolated Chrome profile had no historical Local data. Therefore, this verifies code-path isolation and regression suite behavior, not retention of a specific user's existing browser database contents.
