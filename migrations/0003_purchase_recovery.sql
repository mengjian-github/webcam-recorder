-- Guest purchases stay recoverable: the webhook records the plan against the
-- checkout's customer email, and signing in with that email moves the plan
-- onto the account.
CREATE TABLE IF NOT EXISTS purchase_recovery (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  provider TEXT NOT NULL,
  tier TEXT NOT NULL,
  period TEXT,
  checkout_id TEXT,
  amount_usd REAL,
  status TEXT NOT NULL DEFAULT 'paid',
  claimed_at TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS purchase_recovery_checkout ON purchase_recovery (provider, checkout_id);
CREATE INDEX IF NOT EXISTS purchase_recovery_email ON purchase_recovery (email);

-- Plan granted to a signed-in session (/api/auth/me reads client_ref = session id).
CREATE TABLE IF NOT EXISTS shipsite_plans (
  client_ref TEXT NOT NULL,
  tier TEXT NOT NULL,
  status TEXT NOT NULL,
  current_period_end TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (client_ref, tier)
);
