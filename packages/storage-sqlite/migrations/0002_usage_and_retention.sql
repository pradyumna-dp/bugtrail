-- One row per project and UTC day. last_event_id lets later statements of the same transaction see
-- whether their event was given a place in the daily quota.
CREATE TABLE bugtrail_usage (
  project_id TEXT NOT NULL,
  day INTEGER NOT NULL,
  stored INTEGER NOT NULL DEFAULT 0,
  dropped INTEGER NOT NULL DEFAULT 0,
  last_event_id TEXT,
  PRIMARY KEY (project_id, day)
) WITHOUT ROWID;

CREATE INDEX bugtrail_events_by_received ON bugtrail_events (received_at);
