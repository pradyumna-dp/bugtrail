-- A project's own limits. Null means the setting of the whole install.
ALTER TABLE bugtrail_projects ADD COLUMN max_events_per_day INTEGER;
ALTER TABLE bugtrail_projects ADD COLUMN event_days INTEGER;
ALTER TABLE bugtrail_projects ADD COLUMN sample_percent INTEGER;

-- Events left out by sampling.
ALTER TABLE bugtrail_usage ADD COLUMN sampled INTEGER NOT NULL DEFAULT 0;

-- To expire and delete the events of one project without reading everyone's.
CREATE INDEX bugtrail_events_by_project ON bugtrail_events (project_id, received_at);
