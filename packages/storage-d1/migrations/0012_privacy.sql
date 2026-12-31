-- What a project keeps about the people its errors happened to. Null means the default: user IDs are
-- kept, and IP addresses are not.
ALTER TABLE bugtrail_projects ADD COLUMN store_user_id INTEGER;
ALTER TABLE bugtrail_projects ADD COLUMN store_ip INTEGER;
