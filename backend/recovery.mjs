// Guest purchase recovery.
//
// A visitor who checked out while signed out has no account yet: the webhook
// keeps the paid plan on the checkout's customer email (purchase_recovery),
// and when that buyer signs in with the same email the plan is moved onto the
// signed-in session (shipsite_plans, the table /api/auth/me reads), so the
// purchase follows the buyer to another device.

const ensureRecoveryTables = async (env) => {
  if (!env?.DB) return;
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS purchase_recovery (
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
     )`
  ).run();
  await env.DB.prepare(
    `CREATE UNIQUE INDEX IF NOT EXISTS purchase_recovery_checkout
       ON purchase_recovery (provider, checkout_id)`
  ).run();
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS purchase_recovery_email ON purchase_recovery (email)"
  ).run();
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS shipsite_plans (
       client_ref TEXT NOT NULL,
       tier TEXT NOT NULL,
       status TEXT NOT NULL,
       current_period_end TEXT,
       created_at TEXT DEFAULT CURRENT_TIMESTAMP,
       UNIQUE (client_ref, tier)
     )`
  ).run();
};

const normaliseEmail = (value) => String(value || "").trim().toLowerCase();

const periodEnd = (period, createdAt) => {
  const days = period === "year" ? 370 : 35;
  const raw = String(createdAt || "").trim();
  const base = raw ? Date.parse(raw.includes("T") ? raw : `${raw.replace(" ", "T")}Z`) : NaN;
  const from = Number.isFinite(base) ? base : Date.now();
  return new Date(from + days * 24 * 60 * 60 * 1000).toISOString();
};

// Called from the verified webhook right after the purchase is granted:
// keep the plan on the checkout's customer email.
export async function recordRecovery(env, { email, provider, tier, period, checkoutId, amountUsd }) {
  const clean = normaliseEmail(email);
  if (!env?.DB || !clean || !tier || !checkoutId) return;
  await ensureRecoveryTables(env);
  await env.DB.prepare(
    `INSERT OR IGNORE INTO purchase_recovery
       (email, provider, tier, period, checkout_id, amount_usd, status)
     VALUES (?, ?, ?, ?, ?, ?, 'paid')`
  )
    .bind(clean, provider || "stripe", tier, period || "month", checkoutId, amountUsd ?? null)
    .run();
}

// Called on a refund: that purchase is no longer recoverable.
export async function voidRecovery(env, checkoutId) {
  if (!env?.DB || !checkoutId) return;
  await ensureRecoveryTables(env);
  await env.DB.prepare(
    "UPDATE purchase_recovery SET status = 'refunded' WHERE provider = 'stripe' AND checkout_id = ?"
  )
    .bind(checkoutId)
    .run()
    .catch(() => {});
}

// Called when a buyer signs in: any paid guest purchase kept on this email is
// granted to the new signed-in session (client_ref = session id).
export async function claimRecovery(env, email, sessionId) {
  const clean = normaliseEmail(email);
  if (!env?.DB || !clean || !sessionId) return;
  await ensureRecoveryTables(env);
  const rows = await env.DB.prepare(
    "SELECT id, tier, period, created_at FROM purchase_recovery WHERE email = ? AND status = 'paid'"
  )
    .bind(clean)
    .all()
    .catch(() => ({ results: [] }));
  const purchases = rows?.results || [];
  for (const row of purchases) {
    await env.DB.prepare(
      `INSERT INTO shipsite_plans (client_ref, tier, status, current_period_end)
       VALUES (?, ?, 'active', ?)
       ON CONFLICT (client_ref, tier)
       DO UPDATE SET status = 'active', current_period_end = excluded.current_period_end`
    )
      .bind(sessionId, row.tier, periodEnd(row.period, row.created_at))
      .run();
    await env.DB.prepare(
      "UPDATE purchase_recovery SET claimed_at = COALESCE(claimed_at, CURRENT_TIMESTAMP) WHERE id = ?"
    )
      .bind(row.id)
      .run();
  }
}
