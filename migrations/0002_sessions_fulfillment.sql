-- Sessions (platform auth module + the site's own handlers) and shared
-- Stripe fulfillment bookkeeping (webhook + relay dedupe).

CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT UNIQUE,
  user_sub TEXT,
  user_email TEXT,
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS shipsite_auth_identities (
  user_sub TEXT PRIMARY KEY,
  user_email TEXT,
  name TEXT,
  picture TEXT
);

CREATE TABLE IF NOT EXISTS shipsite_plans (
  client_ref TEXT,
  tier TEXT,
  status TEXT,
  started_at TEXT,
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS shipsite_order_events (
  event_id TEXT NOT NULL,
  effect TEXT NOT NULL,
  created_at TEXT,
  PRIMARY KEY (event_id, effect)
);

ALTER TABLE orders ADD COLUMN order_id TEXT;
ALTER TABLE orders ADD COLUMN payment_intent TEXT;

CREATE INDEX IF NOT EXISTS orders_payment_intent ON orders (payment_intent);
