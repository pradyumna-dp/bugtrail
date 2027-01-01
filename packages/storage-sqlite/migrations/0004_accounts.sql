CREATE TABLE bugtrail_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;

-- A person who has not accepted their invitation yet has no password_hash.
CREATE TABLE bugtrail_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  is_owner INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  password_hash TEXT,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER,
  invite_hash TEXT UNIQUE,
  invite_expires_at INTEGER
);

CREATE TABLE bugtrail_project_roles (
  project_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,
  PRIMARY KEY (project_id, user_id)
) WITHOUT ROWID;

CREATE INDEX bugtrail_project_roles_by_user ON bugtrail_project_roles (user_id);

CREATE TABLE bugtrail_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE INDEX bugtrail_sessions_by_user ON bugtrail_sessions (user_id);

CREATE TABLE bugtrail_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  project_id TEXT,
  detail TEXT NOT NULL
);

CREATE INDEX bugtrail_audit_log_by_project ON bugtrail_audit_log (project_id, id);
