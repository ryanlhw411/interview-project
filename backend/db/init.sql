-- Runs automatically the first time the Postgres container starts with an empty volume.
-- To re-run after changes: docker compose down -v && docker compose up --build

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- One row per CSV record. `id` comes from the CSV and is the unique identifier
-- used to detect overlapping uploads.
CREATE TABLE IF NOT EXISTS records (
  id          INTEGER PRIMARY KEY,
  post_id     INTEGER NOT NULL,
  name        TEXT    NOT NULL,
  email       TEXT    NOT NULL,
  body        TEXT    NOT NULL,
  version     INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1), -- bumped on every change (optimistic locking)
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Trigram indexes make ILIKE '%term%' searches fast.
CREATE INDEX IF NOT EXISTS records_name_trgm  ON records USING gin (name  gin_trgm_ops);
CREATE INDEX IF NOT EXISTS records_email_trgm ON records USING gin (email gin_trgm_ops);
CREATE INDEX IF NOT EXISTS records_body_trgm  ON records USING gin (body  gin_trgm_ops);

-- One row per upload, so progress and conflicts can be traced back to it.
CREATE TABLE IF NOT EXISTS uploads (
  id          SERIAL PRIMARY KEY,
  filename    TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'processing'
              CHECK (status IN ('processing', 'completed', 'failed')),
  total_rows  INTEGER NOT NULL DEFAULT 0,  -- data rows in the file (valid + invalid)
  valid_rows  INTEGER NOT NULL DEFAULT 0,  -- rows that passed validation and will be processed
  processed   INTEGER NOT NULL DEFAULT 0,  -- valid rows processed so far (drives the progress bar)
  inserted    INTEGER NOT NULL DEFAULT 0,  -- new ids added
  unchanged   INTEGER NOT NULL DEFAULT 0,  -- id existed with identical data
  conflicts   INTEGER NOT NULL DEFAULT 0,  -- id existed with different data
  invalid     INTEGER NOT NULL DEFAULT 0,  -- rows rejected by validation
  errors      JSONB   NOT NULL DEFAULT '[]', -- first N validation errors: [{line, field, message}]
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

-- An incoming row whose id already exists with different data.
-- Kept pending until a user picks which version to keep.
CREATE TABLE IF NOT EXISTS conflicts (
  id               SERIAL PRIMARY KEY,
  record_id        INTEGER NOT NULL REFERENCES records(id),
  upload_id        INTEGER NOT NULL REFERENCES uploads(id),
  existing_data    JSONB   NOT NULL,   -- snapshot of the record when the conflict was detected
  existing_version INTEGER NOT NULL,   -- record.version at detection time
  incoming_data    JSONB   NOT NULL,
  status           TEXT    NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'kept_existing', 'kept_incoming')),
  resolved_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- A conflict has a resolved time exactly when it is no longer pending.
  CONSTRAINT conflicts_resolved_at_matches_status
    CHECK ((status = 'pending') = (resolved_at IS NULL))
);

CREATE INDEX IF NOT EXISTS conflicts_pending ON conflicts (status) WHERE status = 'pending';
