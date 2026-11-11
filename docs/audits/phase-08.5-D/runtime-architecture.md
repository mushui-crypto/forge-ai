# Runtime Architecture

## Implemented path

Server Mode API (C1 Session and C3 project policy) → `ServerAgentOrchestrator` → durable PostgreSQL plan/job/Invocation rows → `ServerAgentRunner` → `ServerToolRegistry` → scoped `ServerModeService`/repositories → PostgreSQL and, for image output, P08.5-E `StorageService`/S3 provider.

The process-owned server pool starts a single-process polling loop unless `FORGE_AGENT_RUNTIME_ENABLED=false`. Queue rows are claimed with `FOR UPDATE SKIP LOCKED`. Multiple server processes can compete safely for a queued row. Each step uses a separate PostgreSQL transaction and revalidates Session, current Membership/role, and lease before its effect. Model requests happen outside DB transactions.

Plan requests have a durable provider-operation key. A pending or uncertain provider call is never submitted again automatically. TaskRun and Invocation records retain status and output summaries. A successful generated Material is linked to a formal AssetVersion; a durable orphan-intent row precedes object-store writes and is cleared after the enclosing database transaction commits.

## Compatibility

Frozen Local/P08 contracts remain unchanged. PostgreSQL migration additions are 011–016; 001–010 were left intact. AssetVersion updates remain prohibited; permanent deletion is allowed only after a matching tombstone snapshot has been inserted. No Redis, external Worker, or Local→Server migration was added.

## Limits

This is a database-backed worker loop inside the API server process, not a separately deployed worker fleet. Real structured planning, a dependency-aware next-step decision, image generation, RustFS persistence, PostgreSQL AssetVersion linking, and the generated-asset browser flow have been verified. Provider-specific cancellation during a live request, multi-instance deployment/operations, and full reconciliation after a crash between provider response and commit remain unverified or out of scope; see `unresolved-issues.md`.
