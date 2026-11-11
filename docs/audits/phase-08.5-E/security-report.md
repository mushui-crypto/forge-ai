# Security Report

## Controls

- C1 session is resolved on every request. C3 project access and `asset.read`/`asset.write`/`asset.delete` policy are applied before storage actions.
- Actor and project scope come from session and route context. Request body `userId`, `role`, `ownerId`, object key, and download URL are not trusted.
- Project scope is repeated in PostgreSQL predicates and storage IDs are opaque UUIDs. Cross-project private resources return not found where appropriate.
- Bucket is private with public ACL/policy access blocked. Signed upload/download URLs expire and are issued only after authorization.
- Upload bytes are streamed from S3 to the server for actual size/hash/signature checks; a client-declared MIME/size cannot establish final metadata.
- Filenames are sanitized metadata and cannot affect object path. Storage keys are generated server-side.
- Version reference checks protect shared/history files. Deletion is a recoverable two-system operation with durable retry state.
- Upload session and deletion-job foreign keys and project-scoped constraints prevent a material/session from being reused across projects.

## Tested attacks and boundaries

Real PostgreSQL/RustFS route tests tried foreign Project/Material identifiers for upload, listing, download, deletion and AssetVersion association. Owner and Editor upload paths were allowed; Admin and Viewer could read materials but could not upload, according to the C2/C3 resource policy. Viewer deletion was denied. The suite also tested upload declarations that spoof MIME/extensions, invalid content bytes, oversize bodies, signed URL expiry, referenced-file deletion, storage outage during deletion, and subsequent recovery. Independent Chrome exercised genuine signed browser upload, preview, and an interrupted-upload recovery.

## Limits

- Malware scanning, archive decompression limits, deep parser validation, and content disarm are not present.
- A signed URL can be replayed within its short expiry; object keys are single-use for upload through `If-None-Match`, but provider-specific enforcement must be checked for a production provider.
- Presigned URL revocation is not immediate after session revoke/material delete; URLs already issued remain usable until expiry. APIs recheck session and membership at issuance.
- C3/route tests cover currently exposed storage endpoints. Production host TLS, bucket policy and credential rotation are deployment responsibilities and were not tested.
- Current `npm audit` reports 10 moderate findings in the existing ESLint/TypeScript-ESLint development toolchain, via `minimatch` denial-of-service advisory; it reports no high or critical findings. This phase did not apply a potentially major lint-toolchain upgrade. Recheck and update the development dependency set before a release build pipeline is frozen.
