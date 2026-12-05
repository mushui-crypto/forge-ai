CREATE OR REPLACE FUNCTION protect_terminal_agent_invocations() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('succeeded','failed','outcome_unknown') AND NEW.payload IS DISTINCT FROM OLD.payload THEN
    IF OLD.kind = 'tool' AND OLD.status = 'failed' AND NEW.status = 'pending'
      AND OLD.payload->>'name' = 'canvas_object.generate_image'
      AND OLD.payload->>'error' = 'CONTROL_REQUESTED'
      AND OLD.payload#>'{diagnostic,resumablePartialCandidates}' = 'true'::jsonb
      AND jsonb_typeof(OLD.payload#>'{output,candidates}') = 'array'
      AND NEW.completed_at IS NULL AND NEW.payload->>'completedAt' IS NULL
      AND NEW.payload->>'status' = 'pending' AND NEW.payload->>'error' IS NULL
      AND NEW.payload - ARRAY['status','completedAt','error','diagnostic']
        = OLD.payload - ARRAY['status','completedAt','error','diagnostic']
    THEN RETURN NEW;
    END IF;
    RAISE EXCEPTION 'terminal agent invocation results are immutable';
  END IF;
  RETURN NEW;
END;
$$;
