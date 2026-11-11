# AssetVersion Integration Report

## Contract boundary

Existing Asset/AssetVersion Domain Contract and Local MaterialStorage were not changed. To support multiple references without changing the frozen single-source shape, migration 009 adds immutable `asset_version_materials` rows with project, Asset, AssetVersion, Material IDs and a frozen Material snapshot. Foreign keys scope the records to the owning project and cascading project deletion is prevented while storage objects remain by migration 010.

## Routes

- `GET /api/v1/projects/:projectId/assets/:assetId/versions/:versionId/materials`
- `POST /api/v1/projects/:projectId/assets/:assetId/versions/:versionId/materials`

Both resolve Project, Asset, and AssetVersion ownership server-side. The write endpoint takes a Material ID, not a caller-provided user, project or role. The snapshot stores filename, MIME type, byte size, SHA-256, logical Material URI and material ID. Object key remains private.

## Evidence

Real PostgreSQL tests linked one Material to two AssetVersions, denied cross-project association, confirmed that referenced Material deletion is refused, and verified snapshot-based relationships remain. The Server Mode Asset view lists existing version associations and lets an authorized Editor/Owner associate a verified project Material.

## Limits

Current Server APIs do not create Assets or AssetVersions. This feature links only versions already present in PostgreSQL. No C1–C4 contract or previously applied migration was edited. A larger Asset contract change is not required for multi-reference storage in this phase.
