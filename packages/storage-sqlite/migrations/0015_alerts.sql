-- Where a project's alerts go. The address and any password are in "sealed", encrypted with a key
-- that is not in the database.
CREATE TABLE bugtrail_alert_channels (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  hint TEXT NOT NULL,
  sealed TEXT NOT NULL,
  include_message INTEGER NOT NULL,
  service_url TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_at INTEGER,
  last_error TEXT
);

CREATE INDEX bugtrail_alert_channels_by_project ON bugtrail_alert_channels (project_id);

-- Alerts of each hour, to stop after a number of them.
CREATE TABLE bugtrail_alert_counts (
  project_id TEXT NOT NULL,
  hour INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (project_id, hour)
) WITHOUT ROWID;
