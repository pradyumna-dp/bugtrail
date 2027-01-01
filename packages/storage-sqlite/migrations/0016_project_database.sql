-- The name of the database that holds the errors of a project. Null is this one.
ALTER TABLE bugtrail_projects ADD COLUMN database_name TEXT;
