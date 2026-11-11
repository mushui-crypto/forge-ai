ALTER TABLE project_ownership_transfers
  DROP CONSTRAINT project_ownership_transfers_project_id_fkey;
ALTER TABLE project_ownership_transfers
  ADD CONSTRAINT project_ownership_transfers_project_id_fkey
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE RESTRICT;
