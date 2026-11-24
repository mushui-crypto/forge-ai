# PR-03 Image Derivatives

## Data and access

Migration `037_material_image_derivatives.sql` adds `material_derivative_jobs` and `material_derivatives`. Both are scoped to the existing `(project_id, material_id)` row and cascade with that Material. Uniqueness includes the immutable source SHA-256 and processor version (`image-v1`); deterministic private object keys make retries idempotent. Asset, AssetVersion, and canvas references continue to point at the original Material.

The existing authenticated `GET .../storage/materials/:id/preview` endpoint accepts an optional `variant=thumbnail|preview|original`. Omitting it preserves the previous Original behavior. Thumbnail is at most 320 px / WebP 80; Preview is at most 1600 px / WebP 90. The Original route, download, export, and model inputs keep the original bytes. Authorization is checked before an Original or derivative URL is signed. A missing derivative returns `pending` and enqueues work; callers that need a picture can fall back to Original. List surfaces keep their existing placeholder until Thumbnail is ready.

The migration trigger queues verified image Materials after upload or other storage-backed writes. The server process with its own database pool and private storage configuration runs one derivative job at a time. Jobs have bounded attempts and expiring fenced leases; a restarted worker can reclaim expired work. Static JPEG, PNG, and WebP inputs are converted. Animated or unsupported image formats remain untouched as Originals and are marked `unsupported` for derivatives.

## History and cleanup

Backfill only enqueues bounded batches; it does not process images itself. The running server worker consumes the queue. Start with a dry run against a non-production database:

```sh
npm run storage:derivatives:backfill -- --dry-run --limit 100
```

To enqueue a reviewed batch, omit `--dry-run`; constrain it with `--project ID`, `--after MATERIAL_ROW_ID`, `--limit` (1–5000), and `--concurrency` (1–16). `--retry-failed` requeues failed jobs in the selected batch. The command prints `nextAfter`, `hasMore`, and state counts so an operator can checkpoint and resume. It never starts a production-wide scan on its own.

Deleting a Material still uses the existing reference check. Once unreferenced, the deletion transaction fences/cancels workers and records all derivative keys on the durable deletion job before object deletion. Original and derivatives are removed together; provider failures leave a retryable deletion job. Successful deletion removes derivative task and metadata rows. Do not remove bucket objects directly.

## Validation

Run `npm run test:pr03:derivatives` with the isolated test database and private RustFS settings used by the PR-03 acceptance environment. It creates and drops a random temporary database and dedicated bucket; it does not use the existing `forge_ai_test` schema. The test exercises real uploaded RGB, transparent, high-resolution, icon, portrait, game UI, EXIF-oriented, WebP, and unsupported SVG samples, plus a headless Chrome session through the actual asset library and canvas resource picker.

## Integration release qualification

GitHub PR #50 tracks the three original commits. Local typecheck, lint, build, 12 executor/Promotion tests, 28 PostgreSQL HTTP Workflow/Promotion checks, and the private RustFS/Chrome derivative suite passed. These suites use local providers or fixtures and do not dispatch paid models.

A local derivative conversion stress sample ran 12 JPEG/PNG inputs per concurrency setting, including a 6000 × 4000 JPEG and a transparent PNG. At concurrency 1/2/4, throughput was 0.53/0.91/2.10 images/s. Relative to each batch's starting RSS, sampled peak RSS rose approximately 6/60/88 MiB. The first batch started after fixture encoding with elevated RSS, so the absolute peaks from this sequential benchmark are not directly comparable. At concurrency one, the transparent sample took 4.85–6.13 seconds. This is a conversion benchmark, without PostgreSQL or object storage latency and without concurrent Workflow generation. Keep the one-job default pending measurements on the production Worker and verification of generation latency under load.

Release gates still include a production-version snapshot upgrade, confirmation of production API/Worker limits and deployment entry point, and production validation. After migration, application rollback should keep the additive schema in place, stop derivative processing and roll back API and Worker together. Before retrying a failed migration, verify schema migration history and inspect the migration transaction outcome. Start historical processing with a project dry run and a maximum of 20 items in the first batch.
