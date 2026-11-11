CREATE TRIGGER security_audit_events_no_truncate
  BEFORE TRUNCATE ON security_audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION reject_security_audit_mutation();
