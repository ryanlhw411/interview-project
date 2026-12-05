CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS records (
  id          INTEGER PRIMARY KEY,
  post_id     INTEGER NOT NULL,
  name        TEXT    NOT NULL,
  email       TEXT    NOT NULL,
  body        TEXT    NOT NULL,
  version     INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS records_name_trgm  ON records USING gin (name  gin_trgm_ops);
CREATE INDEX IF NOT EXISTS records_email_trgm ON records USING gin (email gin_trgm_ops);
CREATE INDEX IF NOT EXISTS records_body_trgm  ON records USING gin (body  gin_trgm_ops);

CREATE TABLE IF NOT EXISTS uploads (
  id          SERIAL PRIMARY KEY,
  filename    TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'processing'
              CHECK (status IN ('processing', 'completed', 'failed')),
  total_rows  INTEGER NOT NULL DEFAULT 0,
  valid_rows  INTEGER NOT NULL DEFAULT 0,
  processed   INTEGER NOT NULL DEFAULT 0,
  inserted    INTEGER NOT NULL DEFAULT 0,
  unchanged   INTEGER NOT NULL DEFAULT 0,
  conflicts   INTEGER NOT NULL DEFAULT 0,
  invalid     INTEGER NOT NULL DEFAULT 0,
  errors      JSONB   NOT NULL DEFAULT '[]',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS conflicts (
  id               SERIAL PRIMARY KEY,
  record_id        INTEGER NOT NULL REFERENCES records(id),
  upload_id        INTEGER NOT NULL REFERENCES uploads(id),
  existing_data    JSONB   NOT NULL,
  existing_version INTEGER NOT NULL,
  incoming_data    JSONB   NOT NULL,
  status           TEXT    NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'kept_existing', 'kept_incoming')),
  resolved_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT conflicts_resolved_at_matches_status
    CHECK ((status = 'pending') = (resolved_at IS NULL))
);

CREATE INDEX IF NOT EXISTS conflicts_pending ON conflicts (status) WHERE status = 'pending';
