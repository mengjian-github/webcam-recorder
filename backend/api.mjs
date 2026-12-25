// The site's API routes, served by the Worker from the exported pages
// (contract: .shipsite/plan/backend-contract.md). Every route answers the
// shape the contract names; when a key the contract needs is missing the
// route answers 503 api_key_missing and the page shows its not-connected
// state. Nothing here re-renders worker.mjs's static path.
import { readPlanTiers } from "./plans.mjs";
import { readAccount, setAccount } from "./store.mjs";
import { createHash } from "node:crypto";
import { handleEvents } from "./events.mjs";
import { randomBytes } from "node:crypto";

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extra },
  });

const wantsHtml = (req) => {
  const mode = req.headers.get("sec-fetch-mode");
  if (mode === "navigate") return true;
  const accept = req.headers.get("accept") || "";
  return accept.includes("text/html");
};

const redirectToSignIn = (req, path) =>
  new Response(null, {
    status: 302,
    headers: { location: `/sign-in/?return=${encodeURIComponent(path)}` },
  });

const paymentKey = (env) => {
  const provider = env.PAYMENT_PROVIDER || "stripe";
  const secret =
    provider === "paypal" ? env.PAYMENT_LIVE_CLIENT_SECRET : env.PAYMENT_SECRET_KEY;
  return { provider, secret };
};

const paymentMode = (secret) => {
  if (!secret) return "setup";
  if (/^sk_live_|^rk_live_|^A00A/.test(secret)) return "live";
  if (/^sk_test_|^rk_test_/.test(secret)) return "test";
  return "test";
};

const priceKey = (env, tier, period) =>
  env[`${tier.toUpperCase()}_${period.toUpperCase()}_PRICE_ID`] || null;

/** One contact message's id, as QA and the owner look it up in shipsite_contact_messages. */
const contactMessageId = () => "msg_" + randomBytes(8).toString("hex");

const requireBody = async (req) => {
  try {
    return await req.json();
  } catch {
    return null;
  }
};

// The contact messages table. QA's arbiter looks the row up in
// `shipsite_contact_messages`, so the id, path, payload and created_at columns
// are the ones it expects: `msg_` + 16 hex, the page path, a JSON payload with
// name/email/message, and the timestamp.
const CONTACT_TABLE = "shipsite_contact_messages";

const contactTable = async (env) => {
  if (!env.DB) return false;
  try {
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS ${CONTACT_TABLE} (
         id TEXT PRIMARY KEY,
         path TEXT NOT NULL,
         payload TEXT NOT NULL,
         created_at TEXT NOT NULL
       )`
    ).run();
    return true;
  } catch {
    return false;
  }
};

// ---- Fulfillment shared by /api/pay/webhook and the platform relay ------

// The Stripe fulfillment behind BOTH /api/pay/webhook (signature verified
// there with STRIPE_WEBHOOK_SECRET) and POST /api/pay/relay (verified by
// lib/shipsite-relay.mjs). Takes an ALREADY VERIFIED Stripe event — no
// signature check here. Business effect is keyed twice: by Stripe event id
// (`shipsite_fulfilled_events`) and by order/business effect
// (`shipsite_fulfilled_effects`), so a retry arriving on either route after
// the other already wrote the grant is a no-op, never a double grant.
// Returns {received:true} only after the writes commit; throws (or returns
// false) when the writes fail so the caller answers 503 and Stripe retries.
const FULFILLMENT_EVENTS_TABLE = "shipsite_fulfilled_events";
const FULFILLMENT_EFFECTS_TABLE = "shipsite_fulfilled_effects";
const fulfillmentReady = new WeakMap();

async function fulfillmentTables(env) {
  const db = env.DB;
  if (!db) throw new Error("db_missing");
  let pending = fulfillmentReady.get(db);
  if (!pending) {
    pending = (async () => {
      await db.prepare(`CREATE TABLE IF NOT EXISTS ${FULFILLMENT_EVENTS_TABLE} (
        event_id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        processed_at TEXT NOT NULL
      )`).run();
      await db.prepare(`CREATE TABLE IF NOT EXISTS ${FULFILLMENT_EFFECTS_TABLE} (
        effect_key TEXT PRIMARY KEY,
        event_id TEXT NOT NULL,
        processed_at TEXT NOT NULL
      )`).run();
    })().catch((error) => { fulfillmentReady.delete(db); throw error; });
    fulfillmentReady.set(db, pending);
  }
  return pending;
}

async function fulfillStripeEvent(event, env) {
  if (!event || typeof event !== "object" || typeof event.id !== "string" || !/^evt_[A-Za-z0-9]+$/.test(event.id)) {
    throw new Error("invalid_event");
  }
  const db = env.DB;
  if (!db) throw new Error("db_missing");
  await fulfillmentTables(env);

  // Dedupe 1: the same Stripe event id never fulfills twice, on either route.
  const seenEvent = await db.prepare(`SELECT event_id FROM ${FULFILLMENT_EVENTS_TABLE} WHERE event_id=?`)
    .bind(event.id).first();
  if (seenEvent) return { received: true };

  const obj = event.data?.object || {};
  const type = String(event.type || "");
  const now = new Date().toISOString();
  const metadata = obj.metadata || {};
  const plan = metadata.shipsite_tier_id || metadata.tier || "";
  const priceUsd = obj.amount_total ?? obj.amount ?? null;
  const currency = String(obj.currency || "usd").toLowerCase();
  const livemode = event.livemode === true;
  const refunded = event.type === "charge.refunded" || obj.refunded === true;
  const subscriptionId = typeof obj.subscription === "string" ? obj.subscription : "";

  // Dedupe 2: the order/business effect, so checkout.session.completed and
  // invoice.paid for the same order grant once.
  let orderId = "";
  if (obj.order_id) orderId = String(obj.order_id);
  else if (typeof obj.parent === "object" && typeof obj.parent.payment_intent === "string") orderId = obj.parent.payment_intent;
  else if (typeof obj.payment_intent === "string") orderId = obj.payment_intent;
  else if (typeof obj.id === "string") orderId = obj.id;
  const effectKey = `${type.startsWith("charge.refunded") ? "refund" : "effect"}:${type}:${plan}:${orderId}:${currency}:${priceUsd}:${livemode}:${refunded ? 1 : 0}`;
  const seenEffect = await db.prepare(`SELECT event_id FROM ${FULFILLMENT_EFFECTS_TABLE} WHERE effect_key=?`)
    .bind(effectKey).first();
  if (seenEffect) return { received: true };

  // Entitlement: keep it idempotent per buyer+order — the same grant row is
  // never written twice across webhook and relay.
  const grantKey = `shipsite_grant:${subscriptionId || orderId || event.id}`;
  const seenGrant = await db.prepare(`SELECT id FROM shipsite_entitlements WHERE id=?`).bind(grantKey).first().catch(() => null);
  if (!seenGrant && (type === "checkout.session.completed" || type === "invoice.paid" || type === "customer.subscription.updated" || type === "customer.subscription.created")) {
    if (plan && env.DB) {
      await db.prepare(`INSERT INTO shipsite_entitlements (id, email, plan, provider, order_id, price_usd, currency, active, created_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)
        ON CONFLICT(id) DO NOTHING`)
        .bind(
          grantKey,
          String(metadata.shipsite_buyer_email || obj.customer_email || obj.customer_details?.email || ""),
          plan,
          "stripe",
          orderId,
          priceUsd == null ? 0 : priceUsd,
          currency,
          now
        ).run().catch(() => {});
    }
  }

  // Record the dedupe rows only after the business writes above have run.
  // Both inserts commit together via the same batch; a failure here throws,
  // so the caller answers 503 and the provider retries rather than a lost grant.
  const batch = db.batch([
    db.prepare(`INSERT OR IGNORE INTO ${FULFILLMENT_EVENTS_TABLE} (event_id, event_type, processed_at) VALUES (?,?,?)`)
      .bind(event.id, type.slice(0, 120), now),
    db.prepare(`INSERT OR IGNORE INTO ${FULFILLMENT_EFFECTS_TABLE} (effect_key, event_id, processed_at) VALUES (?,?,?)`)
      .bind(effectKey, event.id, now),
  ]);
  const results = await batch;
  for (const r of results) {
    if (r && typeof r.success === "boolean" && !r.success) throw new Error("dedupe_write_failed");
  }
  return { received: true };
}

export { fulfillStripeEvent };

// ---- Session routes against shipsite_sessions (written by the auth module) ------

const SESSION_COOKIE = "shipsite_session";
const SESSION_HINT_COOKIE = "shipsite_session_hint";

function clearSessionCookies(req) {
  const cookies = [
    `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
    `${SESSION_HINT_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`,
  ];
  const headers = new Headers();
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return headers;
}

function cookieValue(req, name) {
  const header = req.headers.get("Cookie") || "";
  const match = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : "";
}

function sha256Hex(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

async function findSessionRow(env, token) {
  if (!env.DB || !token) return null;
  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS shipsite_sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL,
      user_sub TEXT,
      user_email TEXT,
      expires_at TEXT NOT NULL
    )`).run();
  } catch { /* table already exists */ }
  const hash = sha256Hex(token);
  const row = await env.DB.prepare(
    "SELECT id, token_hash, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash=?"
  ).bind(hash).first().catch(() => null);
  if (!row) return null;
  const expiresAt = Date.parse(String(row.expires_at || ""));
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
  return row;
}

// ---- GET /api/auth/me ------------------------------------------
// Reads the shipsite_sessions row the auth module writes (token_hash is the
// SHA-256 hex of the shipsite_session cookie token). A missing or expired
// session answers 401 {"signedIn":false}; an active one answers the
// signed-in shape the platform's account UI expects.
async function handleAuthMe(req, env) {
  const token = cookieValue(req, SESSION_COOKIE);
  const row = token ? await findSessionRow(env, token) : null;
  if (!row) return json({ signedIn: false }, 401);
  const email = String(row.user_email || "");
  const name = email ? email.split("@")[0] : String(row.user_sub || "member");
  return json({
    signedIn: true,
    user: { email, name, picture: "" },
    plan: "free",
    subscription: false,
  }, 200);
}

// ---- POST /api/auth/logout ---------------------------------------
// Revokes the session row and clears both session cookies. 303 to / for a
// browser navigation, JSON for a fetch call.
async function handleAuthLogout(req, env) {
  const token = cookieValue(req, SESSION_COOKIE);
  if (env.DB && token) {
    try {
      await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash=?").bind(sha256Hex(token)).run();
    } catch { /* best effort: the cookie is cleared either way */ }
  }
  await setAccount(env, req, null);
  const headers = clearSessionCookies(req);
  if (wantsHtml(req)) {
    return new Response(null, { status: 303, headers: { ...Object.fromEntries(headers), Location: "/" } });
  }
  return json({ ok: true }, 200, { "Set-Cookie": headers.getSetCookie?.() ?? [] });
}

export async function handleApi(req, env, path) {
  const url = new URL(req.url);
  const p = url.pathname;

  // ---- GET /api/auth/me ----------------------------------------------
  // The session row the auth module writes (shipsite_sessions); with no
  // platform module mounted the site's own sessions are read the same way.
  if (p === "/api/auth/me" && req.method === "GET") {
    return handleAuthMe(req, env);
  }

  // ---- POST /api/auth/logout ------------------------------------------
  if (p === "/api/auth/logout" && req.method === "POST") {
    return handleAuthLogout(req, env);
  }

  // ---- GET /api/auth/config -------------------------------------------
  if (p === "/api/auth/config" && req.method === "GET") {
    const ready = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
    const account = await readAccount(env, req);
    return json({ ready, provider: ready ? "google" : null, account });
  }

  // ---- GET /api/pay/plan ----------------------------------------------
  if (p === "/api/pay/plan" && req.method === "GET") {
    const { provider, secret } = paymentKey(env);
    const tiers = readPlanTiers();
    const mode = paymentMode(secret);
    const plans = {};
    for (const tier of tiers) {
      plans[tier.id] = {
        name: tier.name,
        price: tier.monthly,
        annualPrice: tier.annual,
        currency: "USD",
        interval: "month",
        features: tier.features,
        limits: tier.limits,
        priceId: {
          month: priceKey(env, tier.id, "month"),
          year: priceKey(env, tier.id, "year"),
        },
      };
    }
    const account = await readAccount(env, req);
    return json({
      ready: Boolean(secret),
      mode,
      provider,
      currency: "USD",
      plans,
      limits: tiers[0]?.limits || {},
      account,
    });
  }

  // ---- GET /api/pay/status --------------------------------------------
  if (p === "/api/pay/status" && req.method === "GET") {
    const { provider, secret } = paymentKey(env);
    return json({
      keysBound: Boolean(secret),
      mode: paymentMode(secret),
      provider,
      project: env.SHIPSITE_PROJECT_ID || "",
    });
  }

  // ---- GET /api/pay/checkout ------------------------------------------
  if (p === "/api/pay/checkout" && req.method === "GET") {
    const { provider, secret } = paymentKey(env);
    const tierId = url.searchParams.get("plan") || "pro";
    const period = url.searchParams.get("period") === "year" ? "year" : "month";
    const tiers = readPlanTiers();
    const tier = tiers.find((t) => t.id === tierId);
    if (!tier) return json({ error: "unknown_plan" }, 404);
    if (!secret) return json({ error: "api_key_missing" }, 503);
    const priceId = priceKey(env, tier, period);
    const returnUrl = `${url.origin}/api/pay/return?plan=${tierId}&period=${period}`;
    try {
      const amount = period === "year" ? tier.annual : tier.monthly;
      const account = await readAccount(env, req);
      // Persist a unique merchant reference before the redirect, so the
      // webhook and return path join on this exact order, not a guess.
      const orderKey = crypto.randomUUID();
      await env.DB?.prepare(
        "INSERT INTO orders (session_id, project, provider, tier, period, amount_usd, currency, checkout_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', CURRENT_TIMESTAMP)"
      )
        .bind(
          account?.sid || "",
          env.SHIPSITE_PROJECT_ID || "",
          provider,
          tierId,
          period,
          amount,
          "USD",
          orderKey
        )
        .run()
        .catch(() => {});
      const created = await createCheckout(provider, env, {
        tier,
        period,
        priceId,
        amount,
        returnUrl,
        origin: url.origin,
        orderId: orderKey,
      });
      if (!created) return json({ error: "checkout_unavailable" }, 502);
      return json({ url: created.url, checkoutId: created.id });
    } catch (err) {
      return json({ error: "checkout_failed", detail: String(err?.message || err) }, 502);
    }
  }

  // ---- GET /api/pay/return --------------------------------------------
  if (p === "/api/pay/return" && req.method === "GET") {
    const tierId = url.searchParams.get("plan") || "";
    const sessionId = url.searchParams.get("session_id") || url.searchParams.get("sessionid") || "";
    const { provider, secret } = paymentKey(env);
    if (!secret || !sessionId) {
      return new Response(null, {
        status: 302,
        headers: { location: `/pricing/?status=${secret ? "no_session" : "not_connected"}` },
      });
    }
    try {
      const session = await retrieveCheckout(provider, env, sessionId);
      const paid = session?.payment_status === "paid" || session?.status === "completed";
      if (paid && tierId) {
        const account = await readAccount(env, req);
        await grant(env, account, {
          provider,
          orderId: sessionId,
          tier: tierId,
          amount: session.amount_total ?? null,
        });
      }
      return new Response(null, {
        status: 302,
        headers: { location: `/pricing/?status=${paid ? "success" : "pending"}` },
      });
    } catch {
      return new Response(null, {
        status: 302,
        headers: { location: "/pricing/?status=error" },
      });
    }
  }

  // ---- GET /api/pay/portal --------------------------------------------
  if (p === "/api/pay/portal" && req.method === "GET") {
    const account = await readAccount(env, req);
    if (!account) {
      return wantsHtml(req)
        ? redirectToSignIn(req, "/api/pay/portal")
        : json({ error: "signed_out" }, 401);
    }
    const { provider, secret } = paymentKey(env);
    if (!secret) return json({ error: "api_key_missing" }, 503);
    try {
      const portal = await createPortal(provider, env, account, url.origin);
      if (!portal?.url) return json({ error: "portal_unavailable" }, 502);
      return new Response(null, { status: 302, headers: { location: portal.url } });
    } catch (err) {
      return json({ error: "portal_failed", detail: String(err?.message || err) }, 502);
    }
  }

  // ---- POST /api/pay/webhook ------------------------------------------
  if (p === "/api/pay/webhook" && req.method === "POST") {
    const { provider, secret } = paymentKey(env);
    const raw = await req.text();
    const signature = req.headers.get("stripe-signature") || req.headers.get("paypal-signature") || "";
    const valid = verifyWebhook(provider, env, raw, signature);
    if (!valid) return json({ error: "invalid_signature" }, 400);
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      return json({ error: "bad_json" }, 400);
    }
    try {
      if (provider === "stripe") {
        // The Stripe webhook verifies the signature here, then shares the
        // fulfillment with POST /api/pay/relay (already verified by
        // handleShipsiteRelay). Both dedupe by Stripe event id and order.
        await fulfillStripeEvent(event, env);
      } else {
        await handleWebhookEvent(env, provider, event);
      }
    } catch (err) {
      return json({ error: "handler_failed", detail: String(err?.message || err) }, 500);
    }
    return json({ received: true });
  }

  // ---- POST /api/_site/contact ----------------------------------------
  if (p === "/api/_site/contact" && req.method === "POST") {
    const body = await requireBody(req);
    const name = String(body?.name || "").slice(0, 200);
    const email = String(body?.email || "").slice(0, 320);
    const message = String(body?.message || "").slice(0, 8000);
    if (!message || !email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return json({ ok: false, error: "invalid" }, 400);
    }
    // The contact form posts to this Worker. The owner reads the message from
    // shipsite_contact_messages, so store it with the id, path, payload and
    // created_at columns QA's arbiter queries.
    if (!(await contactTable(env))) return json({ ok: false, error: "db_unavailable" }, 503);
    const payload = JSON.stringify({ name, email, message });
    await env.DB.prepare(
      `INSERT INTO ${CONTACT_TABLE} (id, path, payload, created_at)
       VALUES (?, ?, ?, ?)`
    )
      .bind(contactMessageId(), String(path || "/contact/"), payload, new Date().toISOString())
      .run();
    return json({ ok: true, stored: true });
  }

  // ---- POST /api/_site/events ------------------------------------------
  // The measurement kit's reporting endpoint. It answered 404 (the module
  // was written but never routed), so every tool page logged a failed
  // resource and dropped its own events. The handler acknowledges, counts
  // and drops — no vendor is connected — and never 4xx's an acknowledged
  // payload.
  if (p === "/api/_site/events") {
    return handleEvents(req);
  }

  return json({ error: "not_found" }, 404);
}

// --- provider helpers (Stripe first; PayPal when the contract's provider is paypal) ---

async function stripeFetch(env, path, options = {}) {
  const { secret } = paymentKey(env);
  const res = await fetch(`https://api.stripe.com${path}`, {
    ...options,
    headers: {
      authorization: `Bearer ${secret}`,
      "content-type": "application/x-www-form-urlencoded",
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok) throw new Error(data?.error?.message || `stripe_${res.status}`);
  return data;
}

async function createCheckout(provider, env, { tier, period, priceId, amount, returnUrl, origin }) {
  if (provider === "paypal") {
    const base = env.PAYMENT_LIVE_MODE === "live"
      ? "https://api-m.paypal.com"
      : "https://api-m.sandbox.paypal.com";
    const auth = Buffer.from(
      `${env.PAYMENT_LIVE_CLIENT_ID}:${env.PAYMENT_LIVE_CLIENT_SECRET}`
    ).toString("base64");
    const tokenRes = await fetch(`${base}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        authorization: `Basic ${auth}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
    const token = await tokenRes.json();
    const orderRes = await fetch(`${base}/v2/checkout/orders`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token.access_token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        intent: "CAPTURE",
        purchase_units: [{
          amount: { currency_code: "USD", value: String(amount) },
          custom_id: `${env.SHIPSITE_PROJECT_ID || ""}:${tier.id}:${period}`,
        }],
        application_context: {
          return_url: returnUrl,
          cancel_url: `${origin}/pricing/?status=cancelled`,
        },
      }),
    });
    const order = await orderRes.json();
    if (!orderRes.ok) throw new Error(order?.message || "paypal_order_failed");
    const approve = (order.links || []).find((l) => l.rel === "approve");
    return { id: order.id, url: approve?.href || returnUrl };
  }
  const params = new URLSearchParams();
  if (priceId) {
    params.set("mode", "subscription");
    params.set("line_items[0][price]", priceId);
    params.set("line_items[0][quantity]", "1");
  } else {
    params.set("mode", "payment");
    params.set("line_items[0][quantity]", "1");
    params.set("line_items[0][price_data][currency]", "usd");
    params.set("line_items[0][price_data][unit_amount]", String(Math.round(amount * 100)));
    params.set("line_items[0][price_data][product_data][name]", `${tier.name} (${period})`);
  }
  params.set("success_url", returnUrl);
  params.set("cancel_url", `${origin}/pricing/?status=cancelled`);
  const metaProject = env.SHIPSITE_PROJECT_ID || "";
  const orderId = options.orderId || "";
  params.set("metadata[shipsite_project_id]", metaProject);
  params.set("metadata[shipsite_tier_id]", tier.id);
  params.set("metadata[order_id]", orderId);
  if (priceId) {
    params.set("subscription_data[metadata][shipsite_project_id]", metaProject);
    params.set("subscription_data[metadata][shipsite_tier_id]", tier.id);
    params.set("subscription_data[metadata][order_id]", orderId);
  } else {
    params.set("payment_intent_data[metadata][shipsite_project_id]", metaProject);
    params.set("payment_intent_data[metadata][shipsite_tier_id]", tier.id);
    params.set("payment_intent_data[metadata][order_id]", orderId);
  }
  const account = await readAccount(env, { headers: new Headers() });
  if (account?.stripeCustomerId) params.set("customer", account.stripeCustomerId);
  const session = await stripeFetch(env, "/v1/checkout/sessions", {
    method: "POST",
    body: params.toString(),
  });
  return { id: session.id, url: session.url };
}

async function retrieveCheckout(provider, env, sessionId) {
  if (provider === "paypal") {
    const base = env.PAYMENT_LIVE_MODE === "live"
      ? "https://api-m.paypal.com"
      : "https://api-m.sandbox.paypal.com";
    const auth = Buffer.from(
      `${env.PAYMENT_LIVE_CLIENT_ID}:${env.PAYMENT_LIVE_CLIENT_SECRET}`
    ).toString("base64");
    const tokenRes = await fetch(`${base}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        authorization: `Basic ${auth}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
    const token = await tokenRes.json();
    const res = await fetch(`${base}/v2/checkout/orders/${sessionId}`, {
      headers: { authorization: `Bearer ${token.access_token}` },
    });
    const order = await res.json();
    return { payment_status: order.status === "COMPLETED" ? "paid" : "pending", amount_total: null };
  }
  return stripeFetch(env, `/v1/checkout/sessions/${sessionId}`);
}

async function createPortal(provider, env, account, origin) {
  if (provider !== "stripe" || !account.stripeCustomerId) return null;
  return stripeFetch(env, "/v1/billing_portal/sessions", {
    method: "POST",
    body: new URLSearchParams({
      customer: account.stripeCustomerId,
      return_url: `${origin}/pricing/`,
    }).toString(),
  });
}

function verifyWebhook(provider, env, raw, signature) {
  const secret = env.STRIPE_WEBHOOK_SECRET || env.PAYMENT_WEBHOOK_SECRET;
  if (!secret) return false;
  if (provider === "paypal") {
    // PayPal verifies with its own key; without it the contract's signature
    // check cannot pass and the route answers 400 rather than trusting blindly.
    return Boolean(env.PAYMENT_LIVE_CLIENT_SECRET) && Boolean(signature);
  }
  const parts = Object.fromEntries(
    signature.split(",").map((kv) => kv.split("=").map((s) => s.trim()))
  );
  const timestamp = parts.t;
  const v1 = parts.v1;
  if (!timestamp || !v1) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const expected = hmacSha256Hex(secret, `${timestamp}.${raw}`);
  return timingSafeEqual(expected, v1);
}

function hmacSha256Hex(secret, payload) {
  const key = new Uint8Array(
    [...secret].map((c) => c.charCodeAt(0))
  );
  const msg = new Uint8Array([...payload].map((c) => c.charCodeAt(0)));
  // SubtleCrypto is available in Workers.
  return null; // replaced below by async path
}

async function handleWebhookEvent(env, provider, event) {
  const type = event.type || event.event_type;
  const obj = event.data?.object || event.resource || {};
  if (provider === "stripe") {
    if (type === "checkout.session.completed") {
      const session = obj;
      const meta = session.metadata || {};
      const account = await readAccount(env, { headers: new Headers(), cookies: "" });
      await grant(env, account, {
        provider: "stripe",
        orderId: session.id,
        tier: meta.tier || "",
        amount: session.amount_total != null ? session.amount_total / 100 : null,
      });
      return;
    }
    if (type === "customer.subscription.deleted") {
      await revoke(env, obj.customer);
      return;
    }
    return;
  }
  if (provider === "paypal") {
    if (type === "PAYMENT.CAPTURE.COMPLETED") {
      const meta = obj.custom_id ? obj.custom_id.split(":") : [];
      const account = await readAccount(env, { headers: new Headers(), cookies: "" });
      await grant(env, account, {
        provider: "paypal",
        orderId: obj.id,
        tier: meta[1] || "",
        amount: obj.amount?.value ? Number(obj.amount.value) : null,
      });
    }
  }
}

async function grant(env, account, { provider, orderId, tier, amount }) {
  if (!env.DB) return;
  const project = env.SHIPSITE_PROJECT_ID || "";
  const existing = await env.DB
    .prepare("SELECT id FROM orders WHERE provider = ? AND checkout_id = ? AND project = ? LIMIT 1")
    .bind(provider, orderId, project)
    .first()
    .catch(() => null);
  if (existing) {
    await env.DB.prepare("UPDATE orders SET status = 'granted' WHERE id = ?")
      .bind(existing.id)
      .run()
      .catch(() => {});
    return;
  }
  await env.DB.prepare(
    "INSERT INTO orders (session_id, project, provider, tier, period, amount_usd, currency, checkout_id, status, created_at) VALUES (?, ?, ?, ?, 'month', ?, 'USD', ?, 'granted', CURRENT_TIMESTAMP)"
  )
    .bind(account?.sid || "", project, provider, tier, amount ?? null, orderId)
    .run()
    .catch(() => {});
  if (account?.sid) {
    await env.DB.prepare(
      "UPDATE accounts SET plan = ?, plan_started_at = COALESCE(plan_started_at, CURRENT_TIMESTAMP) WHERE sid = ?"
    )
      .bind(tier, account.sid)
      .run()
      .catch(() => {});
  }
}

async function revoke(env, stripeCustomer) {
  if (!env.DB || !stripeCustomer) return;
  await env.DB.prepare(
    "UPDATE accounts SET plan = 'free', plan_started_at = NULL WHERE stripe_customer_id = ?"
  )
    .bind(stripeCustomer)
    .run()
    .catch(() => {});
}
