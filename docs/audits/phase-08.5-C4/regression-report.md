# Regression Report

Run against the current workspace after C4 security closure. The PostgreSQL tests use the configured real PostgreSQL test database; no reset/truncation was performed.

| Check | Result |
|---|---|
| `npm test` | Passed three consecutive runs: 191 tests each, 0 failures |
| `npm run test:postgres` | Passed: 7 test files, 0 failures; real PostgreSQL |
| `npm run typecheck` | Passed |
| `npm run lint` | Passed |
| `npm run build` | Passed; Vite production bundle created |
| `npm run test:browser:p085-c4` | Passed in independent Chrome against real API/PostgreSQL |

The Local Mode regression suite passed; independent Chrome also switched Local → Server and refreshed/restored Server state. It did not compare every IndexedDB record fixture in Chrome. See `browser-test-results.md` and `local-server-mode-report.md` for coverage limits.
