-- Positions in built files and where they come from in the source, uploaded for each release.
CREATE TABLE bugtrail_source_maps (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  release TEXT NOT NULL,
  file TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  uploaded_at INTEGER NOT NULL,
  used_at INTEGER NOT NULL,
  UNIQUE (project_id, release, file)
);

-- A map is split up, so that translating one stack trace reads only a little of it.
CREATE TABLE bugtrail_source_map_parts (
  id INTEGER PRIMARY KEY,
  map_id TEXT NOT NULL,
  line INTEGER NOT NULL,
  col INTEGER NOT NULL,
  data TEXT NOT NULL,
  UNIQUE (map_id, line, col)
);
