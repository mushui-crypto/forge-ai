CREATE TABLE security_audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id text,
  project_id text,
  action text NOT NULL CHECK (length(action) BETWEEN 1 AND 120),
  resource_type text CHECK (resource_type IS NULL OR length(resource_type) <= 80),
  resource_id text CHECK (resource_id IS NULL OR length(resource_id) <= 200),
  result text NOT NULL CHECK (result IN ('allowed','denied','success','failure')),
  request_id text NOT NULL CHECK (length(request_id) BETWEEN 1 AND 100),
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX security_audit_events_project_time_idx ON security_audit_events(project_id, occurred_at DESC);
CREATE INDEX security_audit_events_actor_time_idx ON security_audit_events(actor_id, occurred_at DESC);

CREATE FUNCTION reject_security_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Security audit events are append-only' USING ERRCODE = '55000';
END $$;
CREATE TRIGGER security_audit_events_immutable
  BEFORE UPDATE OR DELETE ON security_audit_events
  FOR EACH ROW EXECUTE FUNCTION reject_security_audit_mutation();
