-- The text of an ingest key, which is public anyway, so that it can be shown again. Null for read
-- keys, which stay secret, and for keys made before this column.
ALTER TABLE bugtrail_project_keys ADD COLUMN public_key TEXT;
