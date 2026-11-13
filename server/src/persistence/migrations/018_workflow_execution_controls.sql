-- B03: persist cancellation requests without force-terminating active worker leases.
ALTER TABLE server_workflow_jobs
  ADD COLUMN cancel_requested_at timestamptz,
  ADD COLUMN cancel_requested_by text REFERENCES identity_users(id) ON DELETE RESTRICT;
ALTER TABLE server_workflow_jobs
  ADD CONSTRAINT server_workflow_jobs_cancel_request_pair
  CHECK ((cancel_requested_at IS NULL) = (cancel_requested_by IS NULL));
