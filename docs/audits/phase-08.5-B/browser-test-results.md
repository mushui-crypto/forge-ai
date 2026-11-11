# Browser Test Results

Final regression closure used isolated Chrome profiles (Chrome 156.0.8078.80). See [final-browser-regression-report.md](./final-browser-regression-report.md) and [local-mode-regression-report.md](./local-mode-regression-report.md).

| Check | Final result |
|---|---|
| P08.5-A API / Vite Proxy / Client / CORS / request limit / stop-restart | Pass; stop shows safe generic `INVALID_RESPONSE` for proxy's non-JSON 500 |
| E1 Agent UI / Mock TaskRun / refresh / project isolation | Pass |
| Canvas Agent C3-R1 | Pass after updating current UI selectors; TaskRun source linkage, refresh recovery and isolation verified |
| D1 Asset Lifecycle | Pass after updating current asset UI selectors; A–L Chrome lifecycle matrix |
| P08.5-B focused Export UI | Pass; first load, original download, ZIP+manifest download, manifest source and refreshed history |
| F1 Workflow | Pass |
| G1 Review | Pass |
| Project UI | Pass |
| I1 two-project flow | Pass |
| P045-B03 IndexedDB migration/locking/recovery | Pass |
| H1 full Schema Upgrade fixture | Fails with `STORAGE_UNAVAILABLE` before entering Export UI; already recorded on P08.5-A clean-main |
| P045-B04 Canvas | Fails with `REVISION_CONFLICT`; already recorded on P08.5-A clean-main |
| Independent Chrome process restart / IndexedDB recovery | Pass |

The three scenarios requested in Final Regression Closure pass **3/3**. Combined browser matrix: **11/13 pass**; the remaining H1 fixture and P045-B04 failures are known baseline issues. PostgreSQL Repository remains disconnected from the Local Service Graph. No Live TokenBox request was made. Screenshots and logs are in [`browser-evidence/`](./browser-evidence/).
