-- An event identical to a recent one is counted without storing it again. Only its ID is kept, so
-- a resent repeat is still counted once.
CREATE TABLE bugtrail_repeats (
  day INTEGER NOT NULL,
  project_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  PRIMARY KEY (day, project_id, event_id)
) WITHOUT ROWID;

ALTER TABLE bugtrail_usage ADD COLUMN repeated INTEGER NOT NULL DEFAULT 0;

ALTER TABLE bugtrail_events ADD COLUMN content_hash TEXT;

CREATE INDEX bugtrail_events_by_content
  ON bugtrail_events (project_id, content_hash, received_at)
  WHERE content_hash IS NOT NULL;
