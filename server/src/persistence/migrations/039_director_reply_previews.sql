ALTER TABLE agent_conversation_replies
  ADD COLUMN message_id text REFERENCES agent_messages(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX agent_conversation_replies_message_idx
  ON agent_conversation_replies(message_id) WHERE message_id IS NOT NULL;

CREATE TABLE agent_director_reply_previews (
  task_run_id text PRIMARY KEY REFERENCES agent_conversation_runs(task_run_id) ON DELETE CASCADE,
  content text NOT NULL CHECK (char_length(content) <= 3000),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
