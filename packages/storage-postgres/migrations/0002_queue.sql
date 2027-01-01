-- Events that wait to be stored, for those who use bugtrail-queue-postgres. Empty for everyone else.
CREATE TABLE bugtrail.queue_jobs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- JSON, but not jsonb, which refuses some characters that a job may hold.
  body text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  -- When it may be taken. Taking it moves this on, so that it comes back if whoever took it is gone.
  due_at bigint NOT NULL,
  gave_up boolean NOT NULL DEFAULT false
);
CREATE INDEX queue_jobs_by_due ON bugtrail.queue_jobs (due_at, id) WHERE NOT gave_up;
