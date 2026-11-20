-- Phase B Output instances and immutable associations with existing Workflow slots.
CREATE TABLE workflow_canvas_outputs (
  project_id text NOT NULL,
  canvas_id text NOT NULL,
  id text NOT NULL,
  object_id text NOT NULL,
  definition_id text NOT NULL,
  definition_revision integer NOT NULL CHECK (definition_revision > 0),
  node_id text NOT NULL,
  result_port_id text NOT NULL,
  generation_type text NOT NULL CHECK (generation_type IN ('text', 'image')),
  type_locked boolean NOT NULL DEFAULT false,
  current_version integer,
  selection_revision integer NOT NULL DEFAULT 1 CHECK (selection_revision > 0),
  last_execution_id text,
  retired_at timestamptz,
  PRIMARY KEY (project_id, canvas_id, id),
  FOREIGN KEY (project_id, canvas_id) REFERENCES canvas_documents(project_id, id) ON DELETE CASCADE,
  FOREIGN KEY (project_id, definition_id, definition_revision)
    REFERENCES workflow_definition_revisions(project_id, definition_id, revision) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (project_id, last_execution_id) REFERENCES workflow_executions(project_id, id)
    DEFERRABLE INITIALLY DEFERRED,
  CHECK (type_locked = (current_version IS NOT NULL))
);
CREATE UNIQUE INDEX workflow_canvas_outputs_active_object
  ON workflow_canvas_outputs(project_id, canvas_id, object_id) WHERE retired_at IS NULL;
CREATE UNIQUE INDEX workflow_canvas_outputs_active_node
  ON workflow_canvas_outputs(project_id, canvas_id, definition_id, node_id) WHERE retired_at IS NULL;

CREATE TABLE workflow_canvas_output_results (
  project_id text NOT NULL,
  canvas_id text NOT NULL,
  instance_id text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  execution_id text NOT NULL,
  output_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, canvas_id, instance_id, version),
  UNIQUE (project_id, execution_id, output_id),
  UNIQUE (project_id, canvas_id, instance_id, execution_id),
  FOREIGN KEY (project_id, canvas_id, instance_id)
    REFERENCES workflow_canvas_outputs(project_id, canvas_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (project_id, execution_id, output_id)
    REFERENCES workflow_output_slots(project_id, execution_id, output_id) ON DELETE RESTRICT
);
ALTER TABLE workflow_canvas_outputs ADD CONSTRAINT workflow_canvas_outputs_current_result
  FOREIGN KEY (project_id, canvas_id, id, current_version)
  REFERENCES workflow_canvas_output_results(project_id, canvas_id, instance_id, version) ON DELETE RESTRICT;

CREATE FUNCTION workflow_canvas_output_binding_matches(
  owner_project text, definition text, revision_json jsonb, logical_node text, result_port text, generation_type text
) RETURNS boolean LANGUAGE SQL STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM workflow_definition_revisions d
    CROSS JOIN LATERAL jsonb_array_elements(d.payload->'nodes') node
    CROSS JOIN LATERAL jsonb_array_elements(node->'outputs') port
    WHERE d.project_id=owner_project AND d.definition_id=definition AND to_jsonb(d.revision)=revision_json
      AND node->>'id'=logical_node AND node->>'registryVersion' LIKE '%-canvas-output-v1'
      AND node->>'type'=CASE generation_type WHEN 'text' THEN 'ai.text.generate@1' ELSE 'ai.image.generate@1' END
      AND port->>'id'=result_port AND port->>'direction'='output'
      AND port->>'dataType'=CASE generation_type WHEN 'text' THEN 'text@1' ELSE 'material.image@1' END
  );
$$;

CREATE FUNCTION protect_workflow_canvas_output() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.project_id, NEW.canvas_id, NEW.id, NEW.object_id, NEW.definition_id, NEW.node_id)
      IS DISTINCT FROM (OLD.project_id, OLD.canvas_id, OLD.id, OLD.object_id, OLD.definition_id, OLD.node_id) OR
     (OLD.type_locked AND (NOT NEW.type_locked OR
      (NEW.generation_type, NEW.result_port_id) IS DISTINCT FROM (OLD.generation_type, OLD.result_port_id))) OR
     (OLD.retired_at IS NOT NULL AND NEW IS DISTINCT FROM OLD) OR
     NEW.selection_revision <> OLD.selection_revision +
       (CASE WHEN NEW.current_version IS DISTINCT FROM OLD.current_version THEN 1 ELSE 0 END) THEN
    RAISE EXCEPTION 'invalid change to Workflow Output state' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER workflow_canvas_output_state_guard
  BEFORE UPDATE ON workflow_canvas_outputs FOR EACH ROW EXECUTE FUNCTION protect_workflow_canvas_output();

CREATE FUNCTION check_workflow_canvas_output_result() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM workflow_canvas_outputs o
    JOIN workflow_executions e ON e.project_id=o.project_id AND e.id=NEW.execution_id
      AND e.workflow_definition_id=o.definition_id AND e.status='succeeded'
    JOIN workflow_execution_snapshots snap ON snap.project_id=e.project_id AND snap.execution_id=e.id
      AND snap.payload#>'{canvasOutput,version}'='1'::jsonb
      AND snap.payload#>>'{canvasOutput,canvasId}'=o.canvas_id
      AND snap.payload#>>'{canvasOutput,instanceId}'=o.id
      AND snap.payload#>>'{canvasOutput,nodeId}'=o.node_id
      AND snap.payload#>>'{canvasOutput,resultPortId}'=o.result_port_id
      AND snap.payload#>>'{canvasOutput,generationType}'=o.generation_type
    JOIN workflow_output_slots s ON s.project_id=e.project_id AND s.execution_id=e.id AND s.output_id=NEW.output_id
    JOIN workflow_output_operations op ON op.project_id=s.project_id AND op.execution_id=s.execution_id
      AND op.operation_id=s.operation_id AND op.node_run_id=s.node_run_id AND op.attempt=s.attempt AND op.state='published'
    JOIN workflow_node_runs n ON n.project_id=e.project_id AND n.execution_id=e.id AND n.id=s.node_run_id
      AND n.node_id=o.node_id AND n.status='succeeded' AND n.attempts=s.attempt
    JOIN workflow_node_attempts a ON a.project_id=e.project_id AND a.execution_id=e.id
      AND a.node_run_id=n.id AND a.attempt=s.attempt AND a.state='succeeded'
    WHERE o.project_id=NEW.project_id AND o.canvas_id=NEW.canvas_id AND o.id=NEW.instance_id
      AND o.retired_at IS NULL AND o.last_execution_id=NEW.execution_id
      AND s.port_id=o.result_port_id AND s.item_index=0
      AND s.data_type=CASE o.generation_type WHEN 'text' THEN 'text@1' ELSE 'material.image@1' END
  ) THEN
    RAISE EXCEPTION 'Workflow Output requires its own successful result slot' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER workflow_canvas_output_result_guard
  BEFORE INSERT ON workflow_canvas_output_results FOR EACH ROW EXECUTE FUNCTION check_workflow_canvas_output_result();
CREATE TRIGGER workflow_canvas_output_results_immutable
  BEFORE UPDATE OR DELETE ON workflow_canvas_output_results
  FOR EACH ROW EXECUTE FUNCTION reject_workflow_output_publication_mutation();

CREATE FUNCTION protect_workflow_canvas_output_binding() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  instance workflow_canvas_outputs%ROWTYPE;
  previous_binding jsonb := OLD.payload #> '{content,workflowBinding}';
  next_binding jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    next_binding := NEW.payload #> '{content,workflowBinding}';
    IF (OLD.project_id, OLD.document_id, OLD.id, previous_binding)
        IS NOT DISTINCT FROM (NEW.project_id, NEW.document_id, NEW.id, next_binding) THEN
      RETURN NEW;
    END IF;
  END IF;

  SELECT * INTO instance FROM workflow_canvas_outputs
    WHERE project_id=OLD.project_id AND canvas_id=OLD.document_id AND object_id=OLD.id AND retired_at IS NULL
    FOR UPDATE;
  IF FOUND THEN
    IF TG_OP = 'UPDATE' AND (OLD.project_id, OLD.document_id, OLD.id)
        IS NOT DISTINCT FROM (NEW.project_id, NEW.document_id, NEW.id)
        AND next_binding->>'workflowDefinitionId'=instance.definition_id
        AND next_binding->>'nodeId'=instance.node_id AND next_binding->'bindingVersion'='1'::jsonb THEN
      IF instance.type_locked AND NOT workflow_canvas_output_binding_matches(instance.project_id,instance.definition_id,
          next_binding->'definitionRevision',instance.node_id,instance.result_port_id,instance.generation_type) THEN
        RAISE EXCEPTION 'Workflow Output generation type is locked' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END IF;
    IF EXISTS (
      SELECT 1 FROM server_workflow_jobs WHERE project_id=instance.project_id AND execution_id=instance.last_execution_id
        AND state IN ('queued','running','waiting_approval','outcome_unknown')
    ) THEN
      RAISE EXCEPTION 'Workflow Output has an active execution' USING ERRCODE = '23514';
    END IF;
    UPDATE workflow_canvas_outputs SET retired_at=now()
      WHERE project_id=instance.project_id AND canvas_id=instance.canvas_id AND id=instance.id;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER workflow_canvas_output_lifecycle
  BEFORE DELETE OR UPDATE OF payload, project_id, document_id, id ON canvas_objects
  FOR EACH ROW EXECUTE FUNCTION protect_workflow_canvas_output_binding();

-- A pre-success type switch replaces the bound Definition and updates the instance in one transaction.
-- Recheck the final managed binding so a generic revision upgrade cannot bypass Output execution.
CREATE FUNCTION check_workflow_canvas_output_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM workflow_canvas_outputs o
    JOIN canvas_objects c ON c.project_id=o.project_id AND c.document_id=o.canvas_id AND c.id=o.object_id
    WHERE o.project_id=NEW.project_id AND o.canvas_id=NEW.document_id AND o.object_id=NEW.id AND o.retired_at IS NULL
      AND NOT workflow_canvas_output_binding_matches(o.project_id,o.definition_id,
        c.payload#>'{content,workflowBinding,definitionRevision}',o.node_id,o.result_port_id,o.generation_type)
  ) THEN
    RAISE EXCEPTION 'Workflow Output binding must use its configured managed generator' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER workflow_canvas_output_binding_consistency
  AFTER UPDATE OF payload ON canvas_objects DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.payload#>'{content,workflowBinding}' IS DISTINCT FROM NEW.payload#>'{content,workflowBinding}')
  EXECUTE FUNCTION check_workflow_canvas_output_binding();
