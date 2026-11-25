ALTER TABLE agent_messages
  ADD COLUMN artifact_metadata jsonb,
  DROP CONSTRAINT agent_messages_content_check,
  ADD CONSTRAINT agent_messages_content_check CHECK (
    length(content) BETWEEN 1 AND CASE WHEN role = 'assistant' THEN 48000 ELSE 12000 END
  );
