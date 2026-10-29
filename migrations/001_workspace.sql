CREATE TABLE IF NOT EXISTS curbside_workspace (
  owner_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  document JSONB NOT NULL,
  revision BIGINT NOT NULL DEFAULT 0 CHECK (revision >= 0),
  previous_document JSONB,
  previous_revision BIGINT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS curbside_forecast_snapshot (
  owner_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  forecast_id TEXT NOT NULL,
  document JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, forecast_id)
);
CREATE TABLE IF NOT EXISTS curbside_request_limit (
  owner_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  bucket TEXT NOT NULL,
  window_start BIGINT NOT NULL,
  count INTEGER NOT NULL CHECK (count > 0),
  PRIMARY KEY (owner_id, bucket)
);
CREATE TABLE IF NOT EXISTS curbside_migration (
  name TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO curbside_migration(name) VALUES ('001_workspace') ON CONFLICT DO NOTHING;
