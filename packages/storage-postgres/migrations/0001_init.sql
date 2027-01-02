-- Times are Unix milliseconds. Everything is in the schema "bugtrail", which migrate() creates, so
-- this is safe to run in a database that also holds an app's own tables.
-- COLLATE "C" compares IDs byte by byte: faster, and the same on every server.

CREATE TABLE bugtrail.projects (
  id text COLLATE "C" PRIMARY KEY,
  name text COLLATE "C" NOT NULL,
  created_at bigint NOT NULL,
  max_events_per_day bigint,
  event_days integer,
  sample_percent double precision,
  store_user_id boolean,
  store_ip boolean,
  -- The name of the database that holds the errors of this project. Null is this one.
  database_name text,
  -- What the events of this project take, because Postgres cannot tell which space a delete freed.
  event_bytes bigint NOT NULL DEFAULT 0
);

CREATE TABLE bugtrail.project_keys (
  id text COLLATE "C" PRIMARY KEY,
  type text NOT NULL,
  name text NOT NULL,
  key_hash text COLLATE "C" NOT NULL UNIQUE,
  public_key text,
  project_ids jsonb NOT NULL,
  allowed_origins jsonb,
  allowed_apps jsonb,
  permissions jsonb,
  created_at bigint NOT NULL,
  expires_at bigint,
  revoked_at bigint
);

CREATE TABLE bugtrail.issues (
  id text COLLATE "C" PRIMARY KEY,
  project_id text COLLATE "C" NOT NULL,
  fingerprint text COLLATE "C" NOT NULL,
  type text NOT NULL,
  message text NOT NULL,
  culprit text,
  status text COLLATE "C" NOT NULL DEFAULT 'open',
  platform text COLLATE "C" NOT NULL,
  first_release text,
  last_release text,
  first_seen bigint NOT NULL,
  last_seen bigint NOT NULL,
  event_count bigint NOT NULL DEFAULT 0,
  user_count bigint NOT NULL DEFAULT 0,
  resolved_at bigint,
  resolved_release text,
  UNIQUE (project_id, fingerprint)
);
CREATE INDEX issues_by_last_seen ON bugtrail.issues (project_id, last_seen, id);
CREATE INDEX issues_by_status ON bugtrail.issues (project_id, status);

CREATE TABLE bugtrail.events (
  project_id text COLLATE "C" NOT NULL,
  id text COLLATE "C" NOT NULL,
  issue_id text COLLATE "C" NOT NULL,
  occurred_at bigint NOT NULL,
  received_at bigint NOT NULL,
  -- Not jsonb, which would change the order of the tags and context that people see.
  payload json NOT NULL,
  content_hash text COLLATE "C",
  bytes integer NOT NULL,
  PRIMARY KEY (project_id, id)
);
CREATE INDEX events_by_issue ON bugtrail.events (issue_id, occurred_at, id);
CREATE INDEX events_by_received ON bugtrail.events (received_at);
CREATE INDEX events_by_project ON bugtrail.events (project_id, received_at);
CREATE INDEX events_by_content ON bugtrail.events (project_id, content_hash, received_at)
  WHERE content_hash IS NOT NULL;

CREATE TABLE bugtrail.issue_users (
  issue_id text COLLATE "C" NOT NULL,
  person text COLLATE "C" NOT NULL,
  PRIMARY KEY (issue_id, person)
);

CREATE TABLE bugtrail.issue_facets (
  issue_id text COLLATE "C" NOT NULL,
  kind text COLLATE "C" NOT NULL,
  value text COLLATE "C" NOT NULL,
  project_id text COLLATE "C" NOT NULL,
  first_seen bigint NOT NULL,
  PRIMARY KEY (issue_id, kind, value)
);
CREATE INDEX issue_facets_by_project ON bugtrail.issue_facets (project_id, kind, value, issue_id);

CREATE TABLE bugtrail.counts (
  scope text COLLATE "C" NOT NULL,
  hour integer NOT NULL,
  count bigint NOT NULL,
  PRIMARY KEY (scope, hour)
);

CREATE TABLE bugtrail.usage (
  project_id text COLLATE "C" NOT NULL,
  day integer NOT NULL,
  stored bigint NOT NULL DEFAULT 0,
  repeated bigint NOT NULL DEFAULT 0,
  dropped bigint NOT NULL DEFAULT 0,
  sampled bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, day)
);

CREATE TABLE bugtrail.repeats (
  day integer NOT NULL,
  project_id text COLLATE "C" NOT NULL,
  event_id text COLLATE "C" NOT NULL,
  PRIMARY KEY (day, project_id, event_id)
);

CREATE TABLE bugtrail.lost (
  project_id text COLLATE "C" NOT NULL,
  day integer NOT NULL,
  platform text COLLATE "C" NOT NULL,
  count bigint NOT NULL,
  PRIMARY KEY (project_id, day, platform)
);

CREATE TABLE bugtrail.failures (
  hour integer PRIMARY KEY,
  count bigint NOT NULL
);

CREATE TABLE bugtrail.statuses (
  project_id text COLLATE "C" NOT NULL,
  id text COLLATE "C" NOT NULL,
  label text NOT NULL,
  color integer,
  position integer NOT NULL,
  PRIMARY KEY (project_id, id)
);

CREATE TABLE bugtrail.status_changes (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id text COLLATE "C" NOT NULL UNIQUE,
  issue_id text COLLATE "C" NOT NULL,
  from_status text COLLATE "C" NOT NULL,
  to_status text COLLATE "C" NOT NULL,
  changed_at bigint NOT NULL,
  changed_by text,
  note text,
  undone_at bigint
);
CREATE INDEX status_changes_by_issue ON bugtrail.status_changes (issue_id, seq);

CREATE TABLE bugtrail.source_maps (
  id text COLLATE "C" PRIMARY KEY,
  project_id text COLLATE "C" NOT NULL,
  release text COLLATE "C" NOT NULL,
  file text COLLATE "C" NOT NULL,
  bytes bigint NOT NULL,
  uploaded_at bigint NOT NULL,
  used_at bigint NOT NULL,
  UNIQUE (project_id, release, file)
);

-- A map is split up, so that translating one stack trace reads only a little of it.
CREATE TABLE bugtrail.source_map_parts (
  map_id text COLLATE "C" NOT NULL REFERENCES bugtrail.source_maps ON DELETE CASCADE,
  line integer NOT NULL,
  col integer NOT NULL,
  data text NOT NULL,
  PRIMARY KEY (map_id, line, col)
);

CREATE TABLE bugtrail.meta (
  key text COLLATE "C" PRIMARY KEY,
  value text NOT NULL
);

CREATE TABLE bugtrail.users (
  id text COLLATE "C" PRIMARY KEY,
  email text COLLATE "C" NOT NULL UNIQUE,
  name text NOT NULL,
  is_owner boolean NOT NULL DEFAULT false,
  created_at bigint NOT NULL,
  password_hash text,
  failed_logins integer NOT NULL DEFAULT 0,
  locked_until bigint,
  invite_hash text COLLATE "C" UNIQUE,
  invite_expires_at bigint
);

CREATE TABLE bugtrail.project_roles (
  project_id text COLLATE "C" NOT NULL,
  user_id text COLLATE "C" NOT NULL,
  role text NOT NULL,
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX project_roles_by_user ON bugtrail.project_roles (user_id);

CREATE TABLE bugtrail.sessions (
  token_hash text COLLATE "C" PRIMARY KEY,
  user_id text COLLATE "C" NOT NULL,
  created_at bigint NOT NULL,
  expires_at bigint NOT NULL
);
CREATE INDEX sessions_by_user ON bugtrail.sessions (user_id);

CREATE TABLE bugtrail.audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at bigint NOT NULL,
  actor text NOT NULL,
  action text NOT NULL,
  project_id text COLLATE "C",
  detail text NOT NULL
);
CREATE INDEX audit_log_by_project ON bugtrail.audit_log (project_id, id);

CREATE TABLE bugtrail.alert_channels (
  id text COLLATE "C" PRIMARY KEY,
  project_id text COLLATE "C" NOT NULL,
  kind text NOT NULL,
  name text NOT NULL,
  hint text NOT NULL,
  sealed text NOT NULL,
  include_message boolean NOT NULL,
  service_url text NOT NULL,
  created_at bigint NOT NULL,
  last_at bigint,
  last_error text
);
CREATE INDEX alert_channels_by_project ON bugtrail.alert_channels (project_id);

CREATE TABLE bugtrail.alert_counts (
  project_id text COLLATE "C" NOT NULL,
  hour integer NOT NULL,
  count bigint NOT NULL,
  PRIMARY KEY (project_id, hour)
);

-- Records one event, in one round trip from the app. A change to this function needs a new name, so
-- that servers of the version before keep working while they are replaced.
CREATE FUNCTION bugtrail.record_event_1(
  p_project text, p_event text, p_occurred bigint, p_received bigint, p_payload json,
  p_hash text, p_window bigint, p_quota bigint,
  p_issue text, p_fingerprint text, p_type text, p_message text, p_culprit text,
  p_platform text, p_release text, p_environment text, p_person text,
  OUT result text, OUT is_new boolean, OUT issue_status text, OUT issue_resolved_at bigint,
  OUT issue_resolved_release text, OUT release_first_seen bigint
) LANGUAGE plpgsql AS $$
DECLARE
  v_day integer := p_received / 86400000;
  v_hour integer := p_occurred / 3600000;
  -- With a share of the indexes and of the other tables.
  v_bytes integer := octet_length(p_payload::text) + 400;
  v_repeat boolean;
BEGIN
  is_new := false;
  -- One event of a project at a time. Every statement below sees what the one before it stored.
  PERFORM FROM bugtrail.projects p WHERE p.id = p_project FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    result := 'no_project';
  ELSIF EXISTS (SELECT FROM bugtrail.events e WHERE e.project_id = p_project AND e.id = p_event)
    OR EXISTS (SELECT FROM bugtrail.repeats r
      WHERE r.day IN (v_day, v_day - 1) AND r.project_id = p_project AND r.event_id = p_event)
  THEN
    result := 'duplicate';
  ELSE
    v_repeat := p_hash IS NOT NULL AND EXISTS (SELECT FROM bugtrail.events e
      WHERE e.project_id = p_project AND e.content_hash = p_hash
        AND e.received_at BETWEEN p_received - p_window AND p_received + p_window);
    INSERT INTO bugtrail.usage AS u (project_id, day, stored, repeated)
      VALUES (p_project, v_day, CASE WHEN v_repeat THEN 0 ELSE 1 END, CASE WHEN v_repeat THEN 1 ELSE 0 END)
      ON CONFLICT (project_id, day) DO UPDATE
        SET stored = u.stored + excluded.stored, repeated = u.repeated + excluded.repeated
        WHERE CASE WHEN v_repeat THEN u.repeated ELSE u.stored END < p_quota;
    IF NOT FOUND THEN
      result := CASE WHEN v_repeat THEN 'over_repeat_quota' ELSE 'over_quota' END;
    END IF;
  END IF;

  IF result IS NULL THEN
    result := CASE WHEN v_repeat THEN 'repeated' ELSE 'stored' END;

    INSERT INTO bugtrail.issues
      (id, project_id, fingerprint, type, message, culprit, platform,
       first_release, last_release, first_seen, last_seen)
      VALUES (p_issue, p_project, p_fingerprint, p_type, p_message, p_culprit, p_platform,
        p_release, p_release, p_occurred, p_occurred)
      ON CONFLICT (project_id, fingerprint) DO NOTHING;
    is_new := FOUND;

    INSERT INTO bugtrail.issue_users (issue_id, person)
      SELECT p_issue, p_person WHERE p_person IS NOT NULL ON CONFLICT DO NOTHING;
    UPDATE bugtrail.issues i SET
        event_count = i.event_count + 1,
        user_count = i.user_count + CASE WHEN FOUND THEN 1 ELSE 0 END,
        first_release = CASE WHEN p_occurred < i.first_seen THEN coalesce(p_release, i.first_release)
          ELSE coalesce(i.first_release, p_release) END,
        last_release = CASE WHEN p_occurred >= i.last_seen THEN coalesce(p_release, i.last_release)
          ELSE coalesce(i.last_release, p_release) END,
        first_seen = least(i.first_seen, p_occurred),
        last_seen = greatest(i.last_seen, p_occurred)
      WHERE i.id = p_issue;

    INSERT INTO bugtrail.issue_facets (issue_id, kind, value, project_id, first_seen)
      SELECT p_issue, f.kind, f.value, p_project, p_received
      FROM (VALUES ('release', p_release), ('environment', p_environment)) f (kind, value)
      WHERE f.value IS NOT NULL
      ON CONFLICT DO NOTHING;

    INSERT INTO bugtrail.counts AS c (scope, hour, count)
      VALUES ('issue:' || p_issue, v_hour, 1),
        ('project:' || p_project || ':' || p_platform, v_hour, 1)
      ON CONFLICT (scope, hour) DO UPDATE SET count = c.count + 1;

    IF v_repeat THEN
      INSERT INTO bugtrail.repeats (day, project_id, event_id) VALUES (v_day, p_project, p_event);
    ELSE
      INSERT INTO bugtrail.events
        (project_id, id, issue_id, occurred_at, received_at, payload, content_hash, bytes)
        VALUES (p_project, p_event, p_issue, p_occurred, p_received, p_payload, p_hash, v_bytes);
      UPDATE bugtrail.projects p SET event_bytes = p.event_bytes + v_bytes WHERE p.id = p_project;
    END IF;
  END IF;

  SELECT i.status, i.resolved_at, i.resolved_release,
      (SELECT f.first_seen FROM bugtrail.issue_facets f
       WHERE f.issue_id = i.id AND f.kind = 'release' AND f.value = p_release)
    INTO issue_status, issue_resolved_at, issue_resolved_release, release_first_seen
    FROM bugtrail.issues i WHERE i.id = p_issue;
END $$;
