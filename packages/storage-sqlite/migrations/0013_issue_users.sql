-- Who an issue affected, to count each person once. The person is a hash of their user ID, or of the
-- install ID when there is none. Issues from before this migration start counting at 0.
ALTER TABLE bugtrail_issues ADD COLUMN user_count INTEGER NOT NULL DEFAULT 0;

CREATE TABLE bugtrail_issue_users (
  issue_id TEXT NOT NULL,
  person TEXT NOT NULL,
  PRIMARY KEY (issue_id, person)
) WITHOUT ROWID;
