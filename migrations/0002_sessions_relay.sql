-- shipsite_sessions is written by the platform auth kit (lib/shipsite-auth.mjs)
-- and read by the site's /api/auth/me and /api/auth/logout. shipsite_relay_events
-- holds Stripe event receipts: the relay writes them and the direct
-- /api/pay/webhook dedupes against the same rows, so a retried event through
-- either path grants at most once. The orders columns carry what Stripe
-- fulfillment must preserve (livemode, the subscription a checkout opened).

CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  user_sub TEXT NOT NULL,
  user_email TEXT,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shipsites_sessions_token ON shipsite_sessions (token_hash);

CREATE TABLE IF NOT EXISTS shipsite_relay_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  processed_at_ms INTEGER NOT NULL
);

ALTER TABLE orders ADD COLUMN order_ref TEXT;
ALTER TABLE orders ADD COLUMN livemode INTEGER;
ALTER TABLE orders ADD COLUMN subscription_id TEXT;
