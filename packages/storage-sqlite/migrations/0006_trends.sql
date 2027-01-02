-- Events an hour, for charts. The scope is "issue:<id>" or "project:<id>:<platform>".
CREATE TABLE bugtrail_counts (
  scope TEXT NOT NULL,
  hour INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (scope, hour)
) WITHOUT ROWID;

-- Events that could not be stored, by hour.
CREATE TABLE bugtrail_failures (
  hour INTEGER PRIMARY KEY,
  count INTEGER NOT NULL
);

CREATE INDEX bugtrail_issues_by_status ON bugtrail_issues (project_id, status);

INSERT INTO bugtrail_counts (scope, hour, count)
SELECT 'issue:' || issue_id, occurred_at / 3600000, count(*)
FROM bugtrail_events GROUP BY 1, 2;

INSERT INTO bugtrail_counts (scope, hour, count)
SELECT 'project:' || project_id || ':' || json_extract(payload, '$.platform'),
  occurred_at / 3600000, count(*)
FROM bugtrail_events WHERE json_extract(payload, '$.platform') IS NOT NULL GROUP BY 1, 2;
