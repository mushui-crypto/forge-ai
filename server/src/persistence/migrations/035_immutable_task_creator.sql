-- Formal Task creation writes the authenticated creator into the existing payload.
-- Historical Task payloads retain their original absence of a creator.
CREATE FUNCTION prevent_task_creator_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.payload->'createdByUserId' IS DISTINCT FROM OLD.payload->'createdByUserId' THEN
    RAISE EXCEPTION 'Task creator is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER task_creator_immutable
  BEFORE UPDATE OF payload ON tasks
  FOR EACH ROW EXECUTE FUNCTION prevent_task_creator_change();
