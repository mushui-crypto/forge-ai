CREATE TABLE provider (
  id text PRIMARY KEY,
  name text NOT NULL,
  base_url text NOT NULL,
  api_key_encrypted text NOT NULL,
  key_version integer NOT NULL,
  key_preview text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE model_route (
  role text PRIMARY KEY CHECK (role IN ('llm','image')),
  provider_id text NOT NULL REFERENCES provider(id),
  model_id text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE admin_audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id text NOT NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  before jsonb,
  after jsonb,
  result text NOT NULL CHECK (result IN ('success','failure')),
  request_id text NOT NULL,
  ip text,
  user_agent text,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_audit_log_time_idx ON admin_audit_log(occurred_at DESC);
CREATE INDEX admin_audit_log_actor_time_idx ON admin_audit_log(actor_id, occurred_at DESC);
CREATE INDEX admin_audit_log_target_time_idx ON admin_audit_log(target_type, target_id, occurred_at DESC);

CREATE FUNCTION reject_admin_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Admin audit log is append-only' USING ERRCODE = '55000';
END $$;
CREATE TRIGGER admin_audit_log_immutable
  BEFORE UPDATE OR DELETE ON admin_audit_log
  FOR EACH ROW EXECUTE FUNCTION reject_admin_audit_mutation();
CREATE TRIGGER admin_audit_log_no_truncate
  BEFORE TRUNCATE ON admin_audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION reject_admin_audit_mutation();
