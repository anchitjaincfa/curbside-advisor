CREATE TABLE IF NOT EXISTS curbside_ai_request (
  owner_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  request_id UUID NOT NULL,
  forecast_id TEXT NOT NULL,
  utc_day DATE NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','success','unavailable','quota','invalid_output')),
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  PRIMARY KEY (owner_id, request_id)
);
CREATE INDEX IF NOT EXISTS curbside_ai_request_owner_day ON curbside_ai_request(owner_id,utc_day);
CREATE TABLE IF NOT EXISTS curbside_ai_owner_daily (
  owner_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  utc_day DATE NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0 AND attempts <= 5),
  PRIMARY KEY (owner_id,utc_day)
);
CREATE TABLE IF NOT EXISTS curbside_ai_global_daily (
  utc_day DATE PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0 AND attempts <= 100)
);
CREATE TABLE IF NOT EXISTS curbside_ai_status (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  last_success_at TIMESTAMPTZ,
  last_error_class TEXT CHECK (last_error_class IS NULL OR last_error_class IN ('timeout','credit_unavailable','authentication','provider_rate_limit','provider_error','invalid_response','invalid_output'))
);
INSERT INTO curbside_migration(name) VALUES ('002_advisor') ON CONFLICT DO NOTHING;
