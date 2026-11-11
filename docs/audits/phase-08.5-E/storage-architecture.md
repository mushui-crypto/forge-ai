# Storage Architecture

## Runtime boundary

`ObjectStorageProvider` is the provider port. `S3StorageAdapter` owns the AWS SDK calls; `StorageService` owns policy and lifecycle; `StorageRepository` is implemented with PostgreSQL queries in the storage service; `UploadService` and `DownloadService` behavior is exposed through that service and the business router. UI code calls the Server Mode API and never imports an S3 SDK or SQL repository.

The composition root reads server environment variables and creates the provider only in server mode. Missing configuration leaves existing project/Asset reads available and reports storage unavailability for storage actions. Keys and credentials remain server-side.

## Object and metadata boundaries

- Objects are stored under opaque `projects/{projectId}/objects/{uuid}` keys. User filenames are metadata only.
- Uploads land at a separate opaque staging key. Completion streams the object server-side, enforces byte limits and file signature checks, computes SHA-256, copies it to an immutable final key, then records the Material metadata in PostgreSQL.
- PostgreSQL stores project-scoped metadata and the storage key. The browser receives a short-lived signed URL, never the key or cloud credentials.
- Deletion marks metadata `deletion_pending` and creates a durable job before deleting the object. Failure leaves the job retryable; success marks the metadata `deleted`.
- A material referenced by AssetVersion history cannot be deleted. Project hard-delete is rejected while live files or uncleaned upload staging objects remain.

## S3-compatible provider

Local validation uses RustFS, bound to loopback with an isolated persistent Docker volume. Production provider selection remains open; the S3 adapter is configured by server-only `FORGE_S3_*` environment variables. No production endpoint or credentials were used.

MinIO was preferred in the request, but the upstream MinIO repository reports that it was archived on 2026-04-25 and its historical binaries will not receive security updates. The local harness therefore uses RustFS while keeping the application integration at the S3-compatible port. See [MinIO upstream](https://github.com/minio/minio), [RustFS S3 protocol](https://docs.rustfs.com/en/administration/protocols/s3.html), and [RustFS Docker setup](https://github.com/rustfs/docs.rustfs.com/blob/main/content/en/installation/container/docker.md).

## Scope

Local Mode retains its existing IndexedDB MaterialStorage and service graph. It neither reads nor writes Server Mode metadata. There is no auto-copy, migration, or dual-write path.
