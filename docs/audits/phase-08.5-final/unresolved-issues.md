# Unresolved Issues and Explicit Scope Limits

- H1 Export Schema Upgrade fixture (`STORAGE_UNAVAILABLE` before UI) and P04.5-B04 Canvas (`REVISION_CONFLICT`) are older P08.5-A clean-main baseline failures, separately recorded in P08.5-B reports; they are not new P08.5 regressions.
- D uses a single API-process worker loop. Production multi-instance coordination, metrics and deployment capacity review remain future operational work.
- E uses real RustFS locally and an adapter boundary for future S3-compatible services. A production provider and production credentials are intentionally not configured.
- E cleanup is durable and retryable through explicit records, but no background cleanup Worker is included.
- P08.5 does not migrate IndexedDB, synchronize Local and Server data, or implement API routes and runtime capabilities explicitly marked unopened in C4/D/E reports.
- Full `npm audit` reports 10 moderate development-toolchain findings, 0 high/critical; production-only audit reports 0. No forced major-version downgrade was applied.
- The accepted D model calls' later billing totals were not independently checked in the provider console; usage/request IDs are retained, and no cost is inferred from catalog rates.
