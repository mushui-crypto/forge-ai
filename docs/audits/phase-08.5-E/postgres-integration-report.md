# PostgreSQL Integration Report

## Schema changes

- `009_object_storage.sql`: scoped upload sessions, deletion jobs, storage-key metadata, immutable `asset_version_materials` snapshots and integrity constraints.
- `010_storage_recovery.sql`: staging cleanup tracking, project-delete reference constraints and cascade behavior for historical rows once project removal is valid.
- Migrations 001–008 were not modified. The integration suite points to the dedicated `DATABASE_URL_TEST` database; it does not connect to production or reset the database.

## Real service evidence

`npm run test:postgres` passed 8 tests across the P08.5 PostgreSQL suites, including the P08.5-E route integration. E test used actual PostgreSQL repositories and a real RustFS service; it did not substitute a Mock Repository or Mock provider.

Coverage included upload/session/material row writes, metadata retrieval, idempotent completion, project scoping, Actor scoping, version relations, deletion job retry, project delete protection, and cleanup state. RustFS was stopped and restarted while testing deletion retry. The named object-storage test volume was retained.

## Data handling

Integration test records were not removed by database reset. The E test cleans test objects through authorized APIs where their lifecycle permits it. Some historical test rows remain in the isolated test database by design. No local or development project data was reset.
