-- Times are Unix milliseconds. Every table carries the bugtrail_ prefix, so this file is safe to run
-- in a database that also holds an app's own tables.
-- utf8mb4_0900_bin compares text character by character, so "A" and "a" are two different IDs.
-- A blank line ends each statement: Bugtrail runs them one by one, and keeps track of how far it got.

CREATE TABLE bugtrail_projects (
  id varchar(64) NOT NULL PRIMARY KEY,
  name varchar(400) NOT NULL,
  created_at bigint NOT NULL,
  max_events_per_day bigint,
  event_days int,
  sample_percent double,
  store_user_id boolean,
  store_ip boolean,
  -- The name of the database that holds the errors of this project. Null is this one.
  database_name varchar(64),
  -- What the events of this project take, because MySQL cannot tell which space a delete freed.
  event_bytes bigint NOT NULL DEFAULT 0
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_project_keys (
  id varchar(64) NOT NULL PRIMARY KEY,
  type varchar(32) NOT NULL,
  name varchar(400) NOT NULL,
  key_hash varchar(128) NOT NULL UNIQUE,
  public_key varchar(200),
  -- Lists are JSON.
  project_ids mediumtext NOT NULL,
  allowed_origins mediumtext,
  allowed_apps mediumtext,
  permissions varchar(200),
  created_at bigint NOT NULL,
  expires_at bigint,
  revoked_at bigint
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_issues (
  id varchar(64) NOT NULL PRIMARY KEY,
  project_id varchar(64) NOT NULL,
  fingerprint varchar(128) NOT NULL,
  type mediumtext NOT NULL,
  message mediumtext NOT NULL,
  culprit mediumtext,
  status varchar(64) NOT NULL DEFAULT 'open',
  platform varchar(32) NOT NULL,
  first_release varchar(400),
  last_release varchar(400),
  first_seen bigint NOT NULL,
  last_seen bigint NOT NULL,
  event_count bigint NOT NULL DEFAULT 0,
  user_count bigint NOT NULL DEFAULT 0,
  resolved_at bigint,
  resolved_release varchar(400),
  UNIQUE KEY bugtrail_issues_by_fingerprint (project_id, fingerprint),
  KEY bugtrail_issues_by_last_seen (project_id, last_seen, id),
  KEY bugtrail_issues_by_status (project_id, status)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_events (
  project_id varchar(64) NOT NULL,
  id varchar(64) NOT NULL,
  issue_id varchar(64) NOT NULL,
  occurred_at bigint NOT NULL,
  received_at bigint NOT NULL,
  -- JSON, but not of that type, which would change the order of the tags and context that people see.
  payload longtext NOT NULL,
  content_hash varchar(128),
  bytes int NOT NULL,
  PRIMARY KEY (project_id, id),
  KEY bugtrail_events_by_issue (issue_id, occurred_at, id),
  KEY bugtrail_events_by_received (received_at),
  KEY bugtrail_events_by_project (project_id, received_at),
  KEY bugtrail_events_by_content (project_id, content_hash, received_at)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_issue_users (
  issue_id varchar(64) NOT NULL,
  person varchar(128) NOT NULL,
  PRIMARY KEY (issue_id, person)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_issue_facets (
  issue_id varchar(64) NOT NULL,
  kind varchar(16) NOT NULL,
  value varchar(400) NOT NULL,
  project_id varchar(64) NOT NULL,
  first_seen bigint NOT NULL,
  PRIMARY KEY (issue_id, kind, value),
  KEY bugtrail_issue_facets_by_project (project_id, kind, value, issue_id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_counts (
  scope varchar(128) NOT NULL,
  hour int NOT NULL,
  count bigint NOT NULL,
  PRIMARY KEY (scope, hour)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_usage (
  project_id varchar(64) NOT NULL,
  day int NOT NULL,
  `stored` bigint NOT NULL DEFAULT 0,
  repeated bigint NOT NULL DEFAULT 0,
  dropped bigint NOT NULL DEFAULT 0,
  sampled bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, day)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_repeats (
  day int NOT NULL,
  project_id varchar(64) NOT NULL,
  event_id varchar(64) NOT NULL,
  PRIMARY KEY (day, project_id, event_id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_lost (
  project_id varchar(64) NOT NULL,
  day int NOT NULL,
  platform varchar(32) NOT NULL,
  count bigint NOT NULL,
  PRIMARY KEY (project_id, day, platform)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_failures (
  hour int NOT NULL PRIMARY KEY,
  count bigint NOT NULL
);

CREATE TABLE bugtrail_statuses (
  project_id varchar(64) NOT NULL,
  id varchar(64) NOT NULL,
  label varchar(200) NOT NULL,
  color int,
  position int NOT NULL,
  PRIMARY KEY (project_id, id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_status_changes (
  seq bigint NOT NULL AUTO_INCREMENT PRIMARY KEY,
  id varchar(64) NOT NULL UNIQUE,
  issue_id varchar(64) NOT NULL,
  from_status varchar(64) NOT NULL,
  to_status varchar(64) NOT NULL,
  changed_at bigint NOT NULL,
  changed_by varchar(400),
  note text,
  undone_at bigint,
  KEY bugtrail_status_changes_by_issue (issue_id, seq)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_source_maps (
  id varchar(64) NOT NULL PRIMARY KEY,
  project_id varchar(64) NOT NULL,
  `release` varchar(400) NOT NULL,
  file text NOT NULL,
  -- A path can be too long for an index.
  file_hash binary(32) NOT NULL,
  bytes bigint NOT NULL,
  uploaded_at bigint NOT NULL,
  used_at bigint NOT NULL,
  UNIQUE KEY bugtrail_source_maps_by_file (project_id, `release`, file_hash)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

-- A map is split up, so that translating one stack trace reads only a little of it.
CREATE TABLE bugtrail_source_map_parts (
  map_id varchar(64) NOT NULL,
  line int NOT NULL,
  col int NOT NULL,
  data mediumtext NOT NULL,
  PRIMARY KEY (map_id, line, col)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_meta (
  `key` varchar(200) NOT NULL PRIMARY KEY,
  value mediumtext NOT NULL
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_users (
  id varchar(64) NOT NULL PRIMARY KEY,
  email varchar(320) NOT NULL UNIQUE,
  name varchar(400) NOT NULL,
  is_owner boolean NOT NULL DEFAULT false,
  created_at bigint NOT NULL,
  password_hash varchar(400),
  failed_logins int NOT NULL DEFAULT 0,
  locked_until bigint,
  invite_hash varchar(128) UNIQUE,
  invite_expires_at bigint
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_project_roles (
  project_id varchar(64) NOT NULL,
  user_id varchar(64) NOT NULL,
  role varchar(32) NOT NULL,
  PRIMARY KEY (project_id, user_id),
  KEY bugtrail_project_roles_by_user (user_id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_sessions (
  token_hash varchar(128) NOT NULL PRIMARY KEY,
  user_id varchar(64) NOT NULL,
  created_at bigint NOT NULL,
  expires_at bigint NOT NULL,
  KEY bugtrail_sessions_by_user (user_id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_audit_log (
  id bigint NOT NULL AUTO_INCREMENT PRIMARY KEY,
  at bigint NOT NULL,
  actor varchar(400) NOT NULL,
  action varchar(200) NOT NULL,
  project_id varchar(64),
  detail mediumtext NOT NULL,
  KEY bugtrail_audit_log_by_project (project_id, id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_alert_channels (
  id varchar(64) NOT NULL PRIMARY KEY,
  project_id varchar(64) NOT NULL,
  kind varchar(32) NOT NULL,
  name varchar(400) NOT NULL,
  hint text NOT NULL,
  sealed mediumtext NOT NULL,
  include_message boolean NOT NULL,
  service_url text NOT NULL,
  created_at bigint NOT NULL,
  last_at bigint,
  last_error text,
  KEY bugtrail_alert_channels_by_project (project_id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

CREATE TABLE bugtrail_alert_counts (
  project_id varchar(64) NOT NULL,
  hour int NOT NULL,
  count bigint NOT NULL,
  PRIMARY KEY (project_id, hour)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;

-- Records one event, in one round trip from the app. A change to this procedure needs a new name, so
-- that servers of the version before keep working while they are replaced.
CREATE PROCEDURE bugtrail_record_event_1(
  p_project varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin,
  p_event varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin,
  p_occurred bigint,
  p_received bigint,
  p_payload longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin,
  p_hash varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin,
  p_window bigint,
  p_quota bigint,
  p_issue varchar(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin,
  p_fingerprint varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin,
  p_type mediumtext CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin,
  p_message mediumtext CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin,
  p_culprit mediumtext CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin,
  p_platform varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin,
  p_release varchar(400) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin,
  p_environment varchar(400) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin,
  p_person varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin
) SQL SECURITY INVOKER
BEGIN
  DECLARE v_day int DEFAULT p_received DIV 86400000;
  DECLARE v_hour int DEFAULT p_occurred DIV 3600000;
  -- With a share of the indexes and of the other tables.
  DECLARE v_bytes int DEFAULT length(p_payload) + 400;
  DECLARE v_project, v_known, v_repeat, v_new, v_met boolean DEFAULT false;
  DECLARE v_used bigint DEFAULT 0;
  DECLARE v_result varchar(32);
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    RESIGNAL;
  END;
  -- Ends the transaction of the caller, which did nothing in it yet.
  COMMIT;
  -- Every statement sees what others have finished by then, and locks no gaps between rows.
  SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
  START TRANSACTION;
  -- One event of a project at a time.
  SELECT count(*) > 0 INTO v_project FROM (
    SELECT id FROM bugtrail_projects WHERE id = p_project FOR UPDATE) p;
  SELECT EXISTS (SELECT 1 FROM bugtrail_events WHERE project_id = p_project AND id = p_event)
    OR EXISTS (SELECT 1 FROM bugtrail_repeats
      WHERE day IN (v_day, v_day - 1) AND project_id = p_project AND event_id = p_event)
    INTO v_known;
  IF NOT v_project THEN
    SET v_result = 'no_project';
  ELSEIF v_known THEN
    SET v_result = 'duplicate';
  ELSE
    SELECT p_hash IS NOT NULL AND EXISTS (SELECT 1 FROM bugtrail_events
      WHERE project_id = p_project AND content_hash = p_hash
        AND received_at BETWEEN p_received - p_window AND p_received + p_window)
      INTO v_repeat;
    SELECT coalesce(max(CASE WHEN v_repeat THEN repeated ELSE `stored` END), 0) INTO v_used
      FROM bugtrail_usage WHERE project_id = p_project AND day = v_day;
    IF v_used >= p_quota THEN
      SET v_result = CASE WHEN v_repeat THEN 'over_repeat_quota' ELSE 'over_quota' END;
    END IF;
  END IF;
  IF v_result IS NULL THEN
    SET v_result = CASE WHEN v_repeat THEN 'repeated' ELSE 'stored' END;
    INSERT INTO bugtrail_usage (project_id, day, `stored`, repeated)
      VALUES (p_project, v_day, NOT v_repeat, v_repeat)
      ON DUPLICATE KEY UPDATE
        `stored` = `stored` + (NOT v_repeat), repeated = repeated + v_repeat;
    SELECT count(*) = 0 INTO v_new FROM bugtrail_issues
      WHERE project_id = p_project AND fingerprint = p_fingerprint;
    IF v_new THEN
      INSERT INTO bugtrail_issues
        (id, project_id, fingerprint, type, message, culprit, platform,
         first_release, last_release, first_seen, last_seen)
        VALUES (p_issue, p_project, p_fingerprint, p_type, p_message, p_culprit, p_platform,
          p_release, p_release, p_occurred, p_occurred);
    END IF;
    SELECT p_person IS NULL OR EXISTS (SELECT 1 FROM bugtrail_issue_users
      WHERE issue_id = p_issue AND person = p_person) INTO v_met;
    IF NOT v_met THEN
      INSERT INTO bugtrail_issue_users (issue_id, person) VALUES (p_issue, p_person);
    END IF;
    -- From left to right: MySQL uses the new value of a column after it was set, so the times are last.
    UPDATE bugtrail_issues SET
        event_count = event_count + 1,
        user_count = user_count + (NOT v_met),
        first_release = CASE WHEN p_occurred < first_seen THEN coalesce(p_release, first_release)
          ELSE coalesce(first_release, p_release) END,
        last_release = CASE WHEN p_occurred >= last_seen THEN coalesce(p_release, last_release)
          ELSE coalesce(last_release, p_release) END,
        first_seen = least(first_seen, p_occurred),
        last_seen = greatest(last_seen, p_occurred)
      WHERE id = p_issue;
    IF p_release IS NOT NULL THEN
      INSERT INTO bugtrail_issue_facets (issue_id, kind, value, project_id, first_seen)
        VALUES (p_issue, 'release', p_release, p_project, p_received)
        ON DUPLICATE KEY UPDATE kind = kind;
    END IF;
    IF p_environment IS NOT NULL THEN
      INSERT INTO bugtrail_issue_facets (issue_id, kind, value, project_id, first_seen)
        VALUES (p_issue, 'environment', p_environment, p_project, p_received)
        ON DUPLICATE KEY UPDATE kind = kind;
    END IF;
    INSERT INTO bugtrail_counts (scope, hour, count)
      VALUES (concat('issue:', p_issue), v_hour, 1),
        (concat('project:', p_project, ':', p_platform), v_hour, 1)
      ON DUPLICATE KEY UPDATE count = count + 1;
    IF v_repeat THEN
      INSERT INTO bugtrail_repeats (day, project_id, event_id) VALUES (v_day, p_project, p_event);
    ELSE
      INSERT INTO bugtrail_events
        (project_id, id, issue_id, occurred_at, received_at, payload, content_hash, bytes)
        VALUES (p_project, p_event, p_issue, p_occurred, p_received, p_payload, p_hash, v_bytes);
      UPDATE bugtrail_projects SET event_bytes = event_bytes + v_bytes WHERE id = p_project;
    END IF;
  END IF;
  COMMIT;
  -- Hyperdrive cannot pass on rows from a procedure, so the answer waits in a variable. The caller reads
  -- it in this transaction, which keeps the connection theirs.
  START TRANSACTION;
  SET @bugtrail_answer = (
    SELECT json_object('result', v_result, 'isNew', v_new, 'status', i.status,
        'resolvedAt', i.resolved_at, 'resolvedRelease', i.resolved_release,
        'releaseFirstSeen', (SELECT f.first_seen FROM bugtrail_issue_facets f
          WHERE f.issue_id = p_issue AND f.kind = 'release' AND f.value = p_release))
      FROM (SELECT 1 AS one) o LEFT JOIN bugtrail_issues i ON i.id = p_issue);
END;
