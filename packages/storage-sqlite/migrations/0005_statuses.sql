-- When and in which release an issue was last resolved, to recognise it coming back.
ALTER TABLE bugtrail_issues ADD COLUMN resolved_at INTEGER;
ALTER TABLE bugtrail_issues ADD COLUMN resolved_release TEXT;

CREATE TABLE bugtrail_status_changes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  issue_id TEXT NOT NULL,
  from_status TEXT NOT NULL,
  to_status TEXT NOT NULL,
  changed_at INTEGER NOT NULL,
  changed_by TEXT,
  note TEXT,
  undone_at INTEGER
);

CREATE INDEX bugtrail_status_changes_by_issue ON bugtrail_status_changes (issue_id, seq);

-- A team's own statuses, and new names for the built-in ones.
CREATE TABLE bugtrail_statuses (
  project_id TEXT NOT NULL,
  id TEXT NOT NULL,
  label TEXT NOT NULL,
  color INTEGER,
  position INTEGER NOT NULL,
  PRIMARY KEY (project_id, id)
) WITHOUT ROWID;

-- The releases and environments an issue was seen in.
CREATE TABLE bugtrail_issue_facets (
  issue_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  value TEXT NOT NULL,
  project_id TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  PRIMARY KEY (issue_id, kind, value)
) WITHOUT ROWID;

CREATE INDEX bugtrail_issue_facets_by_project
  ON bugtrail_issue_facets (project_id, kind, value, issue_id);

INSERT INTO bugtrail_issue_facets (issue_id, kind, value, project_id, first_seen)
SELECT issue_id, 'release', json_extract(payload, '$.release'), project_id, min(received_at)
FROM bugtrail_events WHERE json_extract(payload, '$.release') IS NOT NULL
GROUP BY issue_id, json_extract(payload, '$.release');

INSERT INTO bugtrail_issue_facets (issue_id, kind, value, project_id, first_seen)
SELECT issue_id, 'environment', json_extract(payload, '$.environment'), project_id, min(received_at)
FROM bugtrail_events WHERE json_extract(payload, '$.environment') IS NOT NULL
GROUP BY issue_id, json_extract(payload, '$.environment');
