# PostgreSQL and RustFS Data Integrity

## Migrations

Read-only comparison against the local isolated test database found 16 migration files and 16 applied rows through `016_agent_control_requests.sql`; all SHA-256 checksums matched, with no missing, extra, or changed migration. Applied migrations were not edited by this final integration pass. No migration was executed against production and no database reset occurred.

## Object and relational consistency

The retained D-generated PNG is 1024×1024, 1,387,090 bytes, SHA-256 `1838e9417169aa152d503aa74d80c2cca3147a4d035cbfa83ef587726f259b22`. P08.5-D reports that the PostgreSQL Material metadata and RustFS object bytes match, and that the object is linked to its formal AssetVersion and TaskRun source snapshot.

The P08.5-E PostgreSQL/RustFS suite (21/21) exercises presigned direct PUT, server-side byte/hash verification, idempotent completion, authorized download, multi-reference protection, deletion failure/retry, and storage/metadata rollback recovery. D PostgreSQL tests verify model/tool Invocation persistence, TaskRun step provenance, retry protection after ambiguous calls, and generated AssetVersion linking. The exact image Prompt and request generation settings are persisted in the model Invocation and compared with the adapter request in the generated-asset integration test.

## Retained test evidence

The D accepted live-model project, TaskRun/Invocation records, RustFS object, Material, and pinned AssetVersion remain together in the isolated `forge_ai_test` database/bucket for audit traceability. They are test-only records, not formal user data. No direct SQL cleanup, project deletion, or data migration was used.
