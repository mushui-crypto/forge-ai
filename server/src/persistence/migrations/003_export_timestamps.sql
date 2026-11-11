ALTER TABLE export_records ADD COLUMN created_at timestamptz;
ALTER TABLE export_records ADD COLUMN updated_at timestamptz;
UPDATE export_records
SET created_at = coalesce((payload->>'createdAt')::timestamptz, now()),
    updated_at = coalesce((payload->>'updatedAt')::timestamptz, (payload->>'createdAt')::timestamptz, now());
ALTER TABLE export_records ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE export_records ALTER COLUMN updated_at SET NOT NULL;
