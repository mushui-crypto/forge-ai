# Git Change Manifest

## Base and candidate policy

- Fetched base: `origin/main` = `2d5a337f012e336a0315b159d7f43be9bdd52d85`.
- Source implementation: local, previously uncommitted P08.5-A/B/C1/C2/C3/C4/E/D work plus this final audit documentation.
- Candidate paths: P08.5 server/frontend/API code and migrations; P08.5 PostgreSQL/RustFS/browser scripts; their Docker/environment examples and package/tool configuration; `docs/architecture/phase-08.5/`; `docs/audits/phase-08.5-{A,B,C1,C2,C3,C4,D,E,final}/`; and the P08.5 status addition in `docs/architecture/README.md`.
- The exact staged path list and blob diff will be reviewed before commit; no `git add -A` or whole-worktree staging is permitted.

## Explicit exclusions

- Tracked modified `docs/audits/phase-04.5-*` screenshots and `docs/audits/phase-04.5-I1/*` JSON/screenshots.
- Tracked modified `scripts/canvas-c3-r1-browser.mjs` and `scripts/d1-asset-browser.mjs`.
- `docs/prototypes/community-v1.3/forge-community-v1.3-figma-svg.zip`, ignored environment files, database volumes, `node_modules`, caches, `dist`, and all other files outside the P08.5 path manifest.

These excluded files remain in the user's workspace unchanged and will not be committed.

## Change totals

Path-limited staging contains **231 files**: 12446 insertions and 127 deletions. The set contains source, migrations, scripts, architecture/phase reports, browser evidence, and the final integration audit. A fresh staged scan found no credential/private-key/bearer patterns, absolute host paths, or files over 2 MB. Only the two known local DSN-template/code paths matched the database-URL pattern.
