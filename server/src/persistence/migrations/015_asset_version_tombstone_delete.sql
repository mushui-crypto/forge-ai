CREATE OR REPLACE FUNCTION reject_asset_version_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND EXISTS (
    SELECT 1
    FROM asset_history_tombstones tombstone,
         jsonb_array_elements(tombstone.version_snapshots) snapshot
    WHERE tombstone.project_id = OLD.project_id
      AND tombstone.asset_id = OLD.asset_id
      AND snapshot->>'id' = OLD.id
  ) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'asset versions are immutable without a tombstone-preserved delete';
END;
$$;
