-- Events that apps say they had to drop before sending, by day and platform.
CREATE TABLE bugtrail_lost (
  project_id TEXT NOT NULL,
  day INTEGER NOT NULL,
  platform TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (project_id, day, platform)
) WITHOUT ROWID;
