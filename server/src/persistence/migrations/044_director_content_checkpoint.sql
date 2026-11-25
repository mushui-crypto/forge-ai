-- Retain the full bounded checkpoint for interrupted Markdown replies. The active
-- conversation projection still limits the visible preview to 12,000 characters.
ALTER TABLE agent_director_reply_previews
  DROP CONSTRAINT agent_director_reply_previews_content_check,
  ADD CONSTRAINT agent_director_reply_previews_content_check CHECK (char_length(content) <= 48000);
