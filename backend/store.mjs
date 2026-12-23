// The site's D1-backed account/session store, shared by every API route.
// An account is identified by an opaque, HttpOnly sid cookie; the row holds
// the plan a verified webhook granted and the Stripe customer a checkout
// created. No email or password is stored here.
const COOKIE = "ws_sid";

export function sidFrom(req) {
  const header = req.headers.get("cookie") || "";
  const match = header.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

export function setCookie(res, sid, maxAge = 60 * 60 * 24 * 180) {
  const headers = new Headers(res.headers);
  headers.append(
    "set-cookie",
    `${COOKIE}=${encodeURIComponent(sid)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`
  );
  return new Response(res.body, { status: res.status, headers });
}

async function ensureTable(env) {
  if (!env.DB) return false;
  try {
    await env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS accounts (sid TEXT PRIMARY KEY, plan TEXT NOT NULL DEFAULT 'free', plan_started_at TEXT, stripe_customer_id TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)"
    ).run();
    return true;
  } catch {
    return false;
  }
}

export async function readAccount(env, req) {
  if (!env.DB) return null;
  if (!(await ensureTable(env))) return null;
  const sid = sidFrom(req);
  if (!sid) return null;
  try {
    const row = await env.DB.prepare(
      "SELECT sid, plan, plan_started_at, stripe_customer_id FROM accounts WHERE sid = ?"
    )
      .bind(sid)
      .first();
    if (!row) return null;
    return {
      sid: row.sid,
      plan: row.plan || "free",
      planStartedAt: row.plan_started_at || null,
      stripeCustomerId: row.stripe_customer_id || null,
    };
  } catch {
    return null;
  }
}

export async function setAccount(env, req, patch) {
  if (!env.DB) return null;
  if (!(await ensureTable(env))) return null;
  let sid = sidFrom(req);
  if (!sid) sid = crypto.randomUUID().replace(/-/g, "");
  try {
    await env.DB.prepare(
      "INSERT INTO accounts (sid, plan, stripe_customer_id) VALUES (?, COALESCE(?, 'free'), ?) ON CONFLICT(sid) DO UPDATE SET plan = COALESCE(?, accounts.plan), stripe_customer_id = COALESCE(?, accounts.stripe_customer_id)"
    )
      .bind(
        sid,
        patch?.plan || null,
        patch?.stripeCustomerId || null,
        patch?.plan || null,
        patch?.stripeCustomerId || null
      )
      .run();
  } catch {
    return null;
  }
  return { sid, plan: patch?.plan || "free" };
}
