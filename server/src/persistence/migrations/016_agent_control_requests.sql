ALTER TABLE server_agent_jobs
  ADD COLUMN control_requested text CHECK (control_requested IN ('pause','cancel'));
