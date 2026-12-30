-- What an agent key may do, as a JSON list. Null for other keys.
ALTER TABLE bugtrail_project_keys ADD COLUMN permissions TEXT;
