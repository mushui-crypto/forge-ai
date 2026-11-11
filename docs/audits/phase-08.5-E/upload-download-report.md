# Upload and Download Report

## Routes

All routes are project scoped to preserve C3 project authorization:

| Method | Route | Behavior |
|---|---|---|
| POST | `/api/v1/projects/:projectId/storage/uploads` | Validate user/session, project role, file policy and idempotency; create pending session and signed PUT |
| GET | `/api/v1/projects/:projectId/storage/uploads` | List caller's scoped, not-yet-cleaned upload sessions |
| POST | `/api/v1/projects/:projectId/storage/uploads/:uploadId/retry` | Issue a new signed PUT for a pending single-part session |
| POST | `/api/v1/projects/:projectId/storage/uploads/:uploadId/complete` | Inspect actual object bytes, size, format and SHA-256; promote and persist Material metadata; idempotent on repeat |
| DELETE | `/api/v1/projects/:projectId/storage/uploads/:uploadId` | Cancel an incomplete upload |
| POST | `/api/v1/projects/:projectId/storage/uploads/:uploadId/cleanup` | Explicitly remove known staging objects and record cleanup |
| GET | `/api/v1/projects/:projectId/storage/materials` | List verified project materials |
| GET | `/api/v1/projects/:projectId/storage/materials/:materialId` | Read scoped metadata |
| GET | `/api/v1/projects/:projectId/storage/materials/:materialId/download` | Authorize and issue a short-lived attachment URL |
| GET | `/api/v1/projects/:projectId/storage/materials/:materialId/preview` | Authorize and issue a short-lived inline URL |
| DELETE | `/api/v1/projects/:projectId/storage/materials/:materialId` | Mark pending, attempt deletion, persist retry job on provider failure |

AssetVersion association endpoints are listed in `asset-version-integration-report.md`.

## Validation and recovery

Filename path segments are discarded and names are never used as object keys. Configurable size limits are enforced against both the declaration and the actual streamed body. The allowlist validates extension/MIME pairing and content signatures for PNG, JPG, WEBP, SVG, PSD, GLB/GLTF, FBX, OBJ, MP3, WAV, OGG, MP4, MOV, ZIP, JSON, and TXT.

The browser test verified a real image PUT, completion, signed preview, and listing after refresh. The PostgreSQL/RustFS test verified large (5 MiB) upload, checksum, repeat completion, invalid extension/MIME and byte signature rejection, cancelled/failed session cleanup, cross-project denial, signed URL expiry, and deletion failure recovery.

## Limits

- No multipart upload or byte-range resume. Retry means a new signed URL for a pending single PUT; the user must retain/reselect the original file if the page lost it.
- No background expiry sweeper. Expired/cancelled/completed staging records require the explicit cleanup endpoint.
- MIME/signature checks establish accepted file envelope and basic magic bytes, not deep format parsing or malware scanning. PSD/FBX/OBJ and similar formats are stored as originals.
- Short-lived URLs are bearer capabilities until expiry; access is reauthorized when issued. Configured TTLs remain an operational security setting.
