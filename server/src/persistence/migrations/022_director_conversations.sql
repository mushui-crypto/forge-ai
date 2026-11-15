CREATE TABLE agent_conversations (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_by text NOT NULL REFERENCES identity_users(id),
  canvas_id text NOT NULL,
  title text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_message_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id,id)
);
CREATE INDEX agent_conversations_activity_idx ON agent_conversations(project_id,last_message_at DESC,id);

CREATE TABLE agent_messages (
  id text PRIMARY KEY,
  project_id text NOT NULL,
  conversation_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('user','assistant')),
  content text NOT NULL CHECK (length(content) BETWEEN 1 AND 12000),
  kind text NOT NULL CHECK (kind IN ('prompt','clarification','reply')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (project_id,conversation_id) REFERENCES agent_conversations(project_id,id) ON DELETE CASCADE,
  UNIQUE(project_id,conversation_id,id)
);
CREATE INDEX agent_messages_conversation_idx ON agent_messages(project_id,conversation_id,created_at,id);

CREATE TABLE agent_conversation_runs (
  project_id text NOT NULL,
  conversation_id text NOT NULL,
  task_run_id text PRIMARY KEY,
  message_id text NOT NULL UNIQUE,
  FOREIGN KEY (project_id,conversation_id,message_id) REFERENCES agent_messages(project_id,conversation_id,id) ON DELETE CASCADE,
  FOREIGN KEY (project_id,task_run_id) REFERENCES task_runs(project_id,id) ON DELETE CASCADE
);
CREATE INDEX agent_conversation_runs_scope_idx ON agent_conversation_runs(project_id,conversation_id);

-- Atomically marks the assistant message written for a Run, including after lease recovery.
CREATE TABLE agent_conversation_replies (
  task_run_id text PRIMARY KEY REFERENCES agent_conversation_runs(task_run_id) ON DELETE CASCADE
);

-- A missing Canvas must surface as an unavailable destination, while its
-- conversation history survives. Inserts and changes are project-scoped.
CREATE FUNCTION check_director_canvas_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM canvas_documents WHERE project_id=NEW.project_id AND id=NEW.canvas_id) THEN
    RAISE foreign_key_violation USING MESSAGE='Conversation Canvas is outside the project.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER agent_conversation_canvas_scope
  BEFORE INSERT OR UPDATE OF project_id,canvas_id ON agent_conversations
  FOR EACH ROW EXECUTE FUNCTION check_director_canvas_scope();
