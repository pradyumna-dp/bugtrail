-- The Android package names allowed to send with an ingest key. Null means no restriction.
ALTER TABLE bugtrail_project_keys ADD COLUMN allowed_apps TEXT;
