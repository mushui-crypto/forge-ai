-- Older replies and markers stay readable; this only widens the preview limit.
ALTER TABLE agent_director_reply_previews
  DROP CONSTRAINT agent_director_reply_previews_content_check,
  ADD CONSTRAINT agent_director_reply_previews_content_check CHECK (char_length(content) <= 12000);
