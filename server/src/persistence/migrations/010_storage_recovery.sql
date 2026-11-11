ALTER TABLE storage_upload_sessions ADD COLUMN staging_cleaned_at timestamptz;
ALTER TABLE asset_version_materials DROP CONSTRAINT asset_version_materials_project_id_version_id_fkey;
ALTER TABLE asset_version_materials ADD CONSTRAINT asset_version_materials_project_id_version_id_fkey
  FOREIGN KEY(project_id, version_id) REFERENCES asset_versions(project_id, id) ON DELETE CASCADE;
ALTER TABLE storage_deletion_jobs DROP CONSTRAINT storage_deletion_jobs_project_id_fkey;
ALTER TABLE storage_deletion_jobs ADD CONSTRAINT storage_deletion_jobs_project_id_fkey
  FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE;

CREATE FUNCTION guard_project_storage_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM material_metadata WHERE project_id=OLD.id AND storage_key IS NOT NULL AND payload->>'storageState'<>'deleted') THEN
    RAISE EXCEPTION 'Project still has stored materials that must be safely deleted first.' USING ERRCODE='23514';
  END IF;
  IF EXISTS (SELECT 1 FROM storage_upload_sessions WHERE project_id=OLD.id AND status IN ('pending','verifying')) THEN
    RAISE EXCEPTION 'Project has incomplete uploads that must be cleaned first.' USING ERRCODE='23514';
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER projects_storage_delete_guard BEFORE DELETE ON projects FOR EACH ROW EXECUTE FUNCTION guard_project_storage_delete();
