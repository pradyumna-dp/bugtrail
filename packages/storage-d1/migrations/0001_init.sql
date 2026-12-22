-- Times are Unix milliseconds. Every table carries the bugtrail_ prefix, so this file is safe to
-- run in a database that also holds an app's own tables.

CREATE TABLE bugtrail_projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE bugtrail_project_keys (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  project_ids TEXT NOT NULL,
  allowed_origins TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  revoked_at INTEGER
);

CREATE TABLE bugtrail_issues (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  type TEXT NOT NULL,
  message TEXT NOT NULL,
  culprit TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  platform TEXT NOT NULL,
  first_release TEXT,
  last_release TEXT,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  event_count INTEGER NOT NULL DEFAULT 0,
  UNIQUE (project_id, fingerprint)
);

CREATE INDEX bugtrail_issues_by_last_seen ON bugtrail_issues (project_id, last_seen, id);

CREATE TABLE bugtrail_events (
  project_id TEXT NOT NULL,
  id TEXT NOT NULL,
  issue_id TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (project_id, id)
);

CREATE INDEX bugtrail_events_by_issue ON bugtrail_events (issue_id, occurred_at, id);
