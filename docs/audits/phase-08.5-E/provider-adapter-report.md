# Provider Adapter Report

## Implemented

- `server/src/modules/storage/provider.ts` defines the `ObjectStorageProvider` port and `S3StorageAdapter` implementation.
- Uses S3-compatible operations for bucket setup, signed PUT/GET, streamed object inspection, promotion from staging to final key, and deletion.
- Bucket setup enables all four S3 Public Access Block flags and applies a CORS allowlist from server configuration.
- Provider endpoint, region, bucket, credentials, and path-style option come from server-only environment variables. No credential is returned from an API.
- Test environment uses RustFS in a dedicated Docker Compose service and persistent named volume, with ports bound to 127.0.0.1.

## Evidence

The PostgreSQL route integration test performed successful signed browser-compatible upload and signed download against RustFS. It also stopped the RustFS service, observed a retryable deletion failure, restarted the service, and completed deletion using the same API operation.

## Limits

- Production provider and deployment configuration remain undecided and untested.
- RustFS is a local test provider; S3 API compatibility does not establish identical behavior for every commercial provider.
- Bucket creation/CORS configuration requires deployment permissions. Production provisioning policy needs to be defined by operations before rollout.
- MinIO was not used because upstream is archived. This deviation is documented in `storage-architecture.md`.
