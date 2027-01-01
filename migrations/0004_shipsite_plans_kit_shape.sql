-- The sign-in kit reads the buyer's plan from shipsite_plans by session id
-- (client_ref) and expiry column current_period_end. An older table in this
-- database used started_at/expires_at; rebuild it with the columns the kit
-- reads, so a guest purchase claimed at sign-in shows up in /api/auth/me.
DROP TABLE IF EXISTS shipsite_plans;
CREATE TABLE shipsite_plans (
  client_ref TEXT NOT NULL,
  tier TEXT NOT NULL,
  status TEXT NOT NULL,
  current_period_end TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS shipsite_plans_client_tier
  ON shipsite_plans (client_ref, tier);
