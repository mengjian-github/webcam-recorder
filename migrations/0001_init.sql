-- Webcam Recorder: initial schema.
-- The runtime also issues these CREATE TABLE IF NOT EXISTS statements on
-- first use (backend/store.mjs, backend/api.mjs); this migration makes the
-- schema explicit and applies it to the preview and production databases.

CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT,
  message TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS accounts (
  sid TEXT PRIMARY KEY,
  plan TEXT NOT NULL DEFAULT 'free',
  plan_started_at TEXT,
  stripe_customer_id TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT,
  project TEXT,
  provider TEXT,
  tier TEXT,
  period TEXT,
  amount_usd REAL,
  currency TEXT,
  checkout_id TEXT,
  status TEXT DEFAULT 'pending',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS orders_provider_checkout ON orders (provider, checkout_id);
CREATE INDEX IF NOT EXISTS orders_session ON orders (session_id);
