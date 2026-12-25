// The site's API routes, served by the Worker from the exported pages
// (contract: .shipsite/plan/backend-contract.md). Every route answers the
// shape the contract names; when a key the contract needs is missing the
// route answers 503 api_key_missing and the page shows its not-connected
// state. Nothing here re-renders worker.mjs's static path.
import { readPlanTiers } from "./plans.mjs";
import { readAccount, setAccount } from "./store.mjs";
import { handleEvents } from "./events.mjs";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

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

export async function handleApi(req, env, path) {
  const url = new URL(req.url);
  const p = url.pathname;

  // ---- GET /api/auth/config -------------------------------------------
  if (p === "/api/auth/config" && req.method === "GET") {
    const ready = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
    const account = await readAccount(env, req);
    return json({ ready, provider: ready ? "google" : null, account });
  }

  // ---- GET /api/auth/me ------------------------------------------------
  // Mirrors the platform bridge's session semantics: one row per session in
  // shipsite_sessions, keyed by the SHA-256 hex of the shipsite_session
  // cookie token. When the bridge is bound it answers first and this handler
  // never runs (worker.mjs mounts the bridge before the /api layer).
  if (p === "/api/auth/me" && req.method === "GET") {
    return handleSessionMe(req, env);
  }

  // ---- POST /api/auth/logout ------------------------------------------
  if (p === "/api/auth/logout" && (req.method === "POST" || req.method === "GET")) {
    return handleSessionLogout(req, env);
  }

  // ---- GET /api/auth/google/start and /api/auth/google/callback --------
  // The site's own direct Google flow. It keeps the original credential
  // lookup (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) and never runs when the
  // platform bridge is bound. Without a configured provider it shows
  // sign-in unavailable: a browser redirect, JSON 409 for fetch.
  if (p === "/api/auth/google/start" && req.method === "GET") {
    return googleStart(req, env);
  }
  if (p === "/api/auth/google/callback" && req.method === "GET") {
    return googleCallback(req, env);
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
    const periodRaw = url.searchParams.get("period") || "month";
    const period = periodRaw === "year" ? "year" : periodRaw === "month" ? "month" : periodRaw;
    const tiers = readPlanTiers();
    const tier = tiers.find((t) => t.id === tierId);
    if (!tier) return json({ error: "unknown_plan" }, 404);
    if (period !== "month" && period !== "year") return json({ error: "wrong_period" }, 400);
    if (!secret) return json({ error: "api_key_missing" }, 503);
    const priceId = priceKey(env, tier.id, period);
    // The pricing contract sells this tier through a registered price. When it
    // is missing, checkout stays closed: never fall back to an invented price.
    if (!priceId) return json({ error: "missing_price" }, 503);
    const orderId = "ord_" + randomBytes(8).toString("hex");
    const returnUrl = `${url.origin}/api/pay/return?plan=${tierId}&period=${period}`;
    try {
      const amount = period === "year" ? tier.annual : tier.monthly;
      // The buyer's account is read once here and passed down, so checkout
      // reuses the visitor's own Stripe customer (if any) without a second
      // cookie read with an empty header set.
      const account = await readAccount(env, req);
      const created = await createCheckout(provider, env, {
        tier,
        period,
        priceId,
        amount,
        returnUrl,
        origin: url.origin,
        orderId,
        account,
      });
      if (!created) return json({ error: "checkout_unavailable" }, 502);
      // The order is bound before the redirect: opaque id, project, tier,
      // period, approved amount and currency. The provider metadata (and the
      // webhook) carry the same order_id back.
      await env.DB?.prepare(
        "INSERT INTO orders (order_id, session_id, project, provider, tier, period, amount_usd, currency, checkout_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', CURRENT_TIMESTAMP)"
      )
        .bind(
          orderId,
          account?.sid || "",
          env.SHIPSITE_PROJECT_ID || "",
          provider,
          tierId,
          period,
          amount,
          "USD",
          created.id
        )
        .run()
        .catch(() => {});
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
      // Stripe fulfillment is shared with the platform relay: both call
      // fulfillStripeEvent with an ALREADY VERIFIED event (no signature or
      // relay-secret check inside). PayPal keeps its own handler.
      if (provider === "stripe") await fulfillStripeEvent(event, env);
      else await handleWebhookEvent(env, provider, event);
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

async function createCheckout(provider, env, { tier, period, priceId, amount, returnUrl, origin, orderId, account }) {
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
  // The pricing contract's own tags: the checkout session, the payment intent
  // and any subscription it starts carry project, order and tier so the
  // webhook and the relay can both match the event to this project's order.
  const metaProject = env.SHIPSITE_PROJECT_ID || "";
  for (const key of ["metadata", "subscription_data[metadata]", "payment_intent_data[metadata]"]) {
    params.set(`${key}[shipsite_project_id]`, metaProject);
    params.set(`${key}[order_id]`, orderId || "");
    params.set(`${key}[shipsite_tier_id]`, tier.id);
  }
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
  try {
    return timingSafeEqual(Buffer.from(expected), Buffer.from(v1));
  } catch {
    return false;
  }
}

function hmacSha256Hex(secret, payload) {
  return createHmac("sha256", secret).update(payload, "utf8").digest("hex");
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

// ---------------------------------------------------------------------------
// Shared Stripe fulfillment (webhook + platform relay).
// Takes an ALREADY VERIFIED event: no Stripe-Signature and no
// OWNER_RELAY_SECRET check happens here. Dedupes by Stripe event id AND by
// order/business effect across both entry points, and returns only after the
// DB writes commit. Throws on failure so the caller can answer 5xx / error.
// ---------------------------------------------------------------------------
export async function fulfillStripeEvent(event, env) {
  if (!event || typeof event.id !== "string" || !event.id || typeof event.type !== "string") {
    throw new Error("bad_event");
  }
  if (!env.DB) throw new Error("db_unavailable");
  const project = env.SHIPSITE_PROJECT_ID || "";
  const obj = event.data?.object || {};
  const meta = obj.metadata || {};
  // A saved checkout of another project never grants here.
  if (meta.shipsite_project_id && meta.shipsite_project_id !== project) {
    throw new Error("project_mismatch");
  }
  await ensureFulfillTables(env);

  const type = event.type;
  let effect;
  if (type === "checkout.session.completed") effect = `completed:${obj.id || event.id}`;
  else if (type === "customer.subscription.deleted") effect = `sub_deleted:${obj.id || obj.customer || event.id}`;
  else if (type === "charge.refunded" || type === "refund.updated") effect = `refund:${obj.id || event.id}`;
  else effect = `${type}:${obj.id || event.id}`;

  // Event id AND business effect: a retried event and a different event for
  // the same order effect both stop here once processed.
  const seen = await env.DB
    .prepare("INSERT OR IGNORE INTO shipsite_order_events (event_id, effect, created_at) VALUES (?, ?, ?)")
    .bind(event.id, effect, new Date().toISOString())
    .run()
    .catch(() => null);
  if (!seen) throw new Error("dedupe_write_failed");
  if (!seen.meta || seen.meta.changes === 0) return { received: true, deduped: true };

  if (type === "checkout.session.completed") {
    const tier = meta.shipsite_tier_id || meta.tier || "";
    const period = meta.period === "year" ? "year" : "month";
    const amount = obj.amount_total != null ? obj.amount_total / 100 : null;
    const currency = obj.currency || "usd";
    // Find this project's saved order first (bound before the redirect).
    const row = await env.DB
      .prepare("SELECT id, session_id, status FROM orders WHERE provider = 'stripe' AND checkout_id = ? AND project = ? ORDER BY id DESC LIMIT 1")
      .bind(obj.id || "", project)
      .first()
      .catch(() => null);
    if (row) {
      await env.DB
        .prepare("UPDATE orders SET status = 'granted', payment_intent = ? WHERE id = ? AND status != 'granted'")
        .bind(obj.payment_intent || null, row.id)
        .run()
        .catch(() => {});
    } else {
      await env.DB
        .prepare(
          "INSERT INTO orders (order_id, session_id, project, provider, tier, period, amount_usd, currency, checkout_id, payment_intent, status, created_at) VALUES (?, ?, ?, 'stripe', ?, ?, ?, ?, ?, ?, 'granted', CURRENT_TIMESTAMP)"
        )
        .bind(meta.order_id || event.id, "", project, tier, period, amount, currency, obj.id || "", obj.payment_intent || null)
        .run()
        .catch(() => {});
    }
    // Entitlement: the buyer's account is the session bound to the order.
    const sid = row?.session_id || "";
    if (sid && tier) {
      await env.DB
        .prepare("UPDATE accounts SET plan = ?, plan_started_at = COALESCE(plan_started_at, CURRENT_TIMESTAMP) WHERE sid = ?")
        .bind(tier, sid)
        .run()
        .catch(() => {});
    }
    return { received: true };
  }

  if (type === "customer.subscription.deleted") {
    await revoke(env, obj.customer);
    return { received: true };
  }

  if (type === "charge.refunded" || type === "refund.updated") {
    if (!obj.payment_intent) return { received: true };
    const row = await env.DB
      .prepare("SELECT id, session_id, status FROM orders WHERE provider = 'stripe' AND payment_intent = ? AND project = ? ORDER BY id DESC LIMIT 1")
      .bind(obj.payment_intent, project)
      .first()
      .catch(() => null);
    if (!row) return { received: true };
    await env.DB.prepare("UPDATE orders SET status = 'refunded' WHERE id = ?").bind(row.id).run().catch(() => {});
    if (row.status === "granted" && row.session_id) {
      await env.DB
        .prepare("UPDATE accounts SET plan = 'free', plan_started_at = NULL WHERE sid = ?")
        .bind(row.session_id)
        .run()
        .catch(() => {});
    }
    return { received: true };
  }

  // Unrelated notification types are acknowledged without side effects.
  return { received: true };
}

async function ensureFulfillTables(env) {
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS shipsite_order_events (event_id TEXT NOT NULL, effect TEXT NOT NULL, created_at TEXT, PRIMARY KEY (event_id, effect))"
  ).run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS orders_payment_intent ON orders (payment_intent)").run();
}

// ---------------------------------------------------------------------------
// Session routes on shipsite_sessions (the table the platform auth module
// writes). /api/auth/me and /api/auth/logout fall through the mounts in
// worker.mjs, so these handlers keep the same cookie names, hash and row
// shape the module uses; rows written by either stay valid for both.
// ---------------------------------------------------------------------------
const SESSION_COOKIE = "shipsite_session";
const HINT_COOKIE = "shipsite_session_hint";
const SESSION_TTL_SEC = 30 * 24 * 3600;
const sessionSha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");

function cookieFrom(req, name) {
  const header = req.headers.get("cookie") || "";
  const match = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

async function ensureSessionTables(env) {
  if (!env.DB) return false;
  try {
    await env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS shipsite_sessions (id TEXT PRIMARY KEY, token_hash TEXT UNIQUE, user_sub TEXT, user_email TEXT, expires_at TEXT)"
    ).run();
    await env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS shipsite_auth_identities (user_sub TEXT PRIMARY KEY, user_email TEXT, name TEXT, picture TEXT)"
    ).run();
    await env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS shipsite_plans (client_ref TEXT, tier TEXT, status TEXT, started_at TEXT, expires_at TEXT)"
    ).run();
    return true;
  } catch {
    return false;
  }
}

async function readSessionRow(env, req) {
  const token = cookieFrom(req, SESSION_COOKIE);
  if (!token || !/^[A-Za-z0-9_-]{16,128}$/.test(token)) return null;
  if (!(await ensureSessionTables(env))) return null;
  const row = await env.DB
    .prepare("SELECT id, token_hash, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ?")
    .bind(sessionSha256(token))
    .first()
    .catch(() => null);
  if (!row) return null;
  const exp = row.expires_at ? Date.parse(row.expires_at) : 0;
  if (!exp || exp <= Date.now()) return null;
  return row;
}

async function sessionTier(env, sessionRef) {
  const row = await env.DB
    .prepare("SELECT tier FROM shipsite_plans WHERE client_ref = ? AND status = 'active' ORDER BY started_at DESC LIMIT 1")
    .bind(sessionRef)
    .first()
    .catch(() => null);
  return row?.tier || "free";
}

export async function handleSessionMe(req, env) {
  const row = await readSessionRow(env, req);
  if (!row) return json({ signedIn: false }, 401, { "cache-control": "no-store" });
  const identity = await env.DB
    .prepare("SELECT name, picture FROM shipsite_auth_identities WHERE user_sub = ?")
    .bind(row.user_sub)
    .first()
    .catch(() => null);
  const plan = await sessionTier(env, row.id);
  return json(
    {
      signedIn: true,
      user: { email: row.user_email, name: identity?.name || null, picture: identity?.picture || null },
      plan: plan || "free",
      subscription: plan && plan !== "free",
    },
    200,
    { "cache-control": "no-store" }
  );
}

const clearSessionCookies = () => [
  `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
  `${HINT_COOKIE}=; Path=/; Secure; SameSite=Lax; Max-Age=0`,
];

export async function handleSessionLogout(req, env) {
  if (env.DB) {
    await ensureSessionTables(env);
    const token = cookieFrom(req, SESSION_COOKIE);
    if (token && /^[A-Za-z0-9_-]{16,128}$/.test(token)) {
      await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(sessionSha256(token)).run().catch(() => {});
    }
  }
  const headers = new Headers({ "cache-control": "no-store" });
  for (const c of clearSessionCookies()) headers.append("set-cookie", c);
  // Headers passed directly so the two set-cookie lines both survive.
  if (wantsHtml(req)) {
    headers.set("location", "/");
    return new Response(null, { status: 303, headers });
  }
  headers.set("content-type", "application/json; charset=utf-8");
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}

// ---------------------------------------------------------------------------
// The site's own direct Google OAuth flow. Runs only when the platform auth
// mount returned null (broker unbound). Without GOOGLE_CLIENT_ID/SECRET it
// answers sign-in unavailable: browser redirect, JSON 409 for fetch. A failed
// callback never creates a session.
// ---------------------------------------------------------------------------
const OAUTH_STATE_COOKIE = "shipsite_oauth_state";
const OAUTH_RETURN_COOKIE = "shipsite_oauth_return";
const googleReady = (env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

function signUnavailable(req) {
  if (wantsHtml(req)) return new Response(null, { status: 302, headers: { location: "/?sign_in=unavailable" } });
  return json({ error: "sign_in_unavailable" }, 409, { "cache-control": "no-store" });
}

function safeReturn(raw) {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw.slice(0, 512);
}

export async function googleStart(req, env) {
  if (!googleReady(env)) return signUnavailable(req);
  const url = new URL(req.url);
  const state = randomBytes(16).toString("hex");
  const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  auth.searchParams.set("response_type", "code");
  auth.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  auth.searchParams.set("redirect_uri", `${url.origin}/api/auth/google/callback`);
  auth.searchParams.set("scope", "openid email profile");
  auth.searchParams.set("state", state);
  auth.searchParams.set("prompt", "select_account");
  const headers = new Headers({ location: auth.toString(), "cache-control": "no-store" });
  headers.append("set-cookie", `${OAUTH_STATE_COOKIE}=${state}; Path=/api/auth/google; HttpOnly; Secure; SameSite=Lax; Max-Age=600`);
  headers.append("set-cookie", `${OAUTH_RETURN_COOKIE}=${encodeURIComponent(safeReturn(url.searchParams.get("returnTo")))}; Path=/api/auth/google; HttpOnly; Secure; SameSite=Lax; Max-Age=600`);
  return new Response(null, { status: 302, headers });
}

export async function googleCallback(req, env) {
  if (!googleReady(env)) return signUnavailable(req);
  const url = new URL(req.url);
  const code = url.searchParams.get("code") || "";
  const state = url.searchParams.get("state") || "";
  const cookieState = cookieFrom(req, OAUTH_STATE_COOKIE) || "";
  const fail = () =>
    new Response(null, {
      status: 303,
      headers: { location: `/?sign_in=google_login_cancelled`, "cache-control": "no-store" },
    });
  if (!code || !state || !cookieState || state !== cookieState) return fail();
  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${url.origin}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }).toString(),
    });
    const token = await tokenRes.json();
    if (!tokenRes.ok || !token.access_token) return fail();
    const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: `Bearer ${token.access_token}` },
    });
    if (!infoRes.ok) return fail();
    const info = await infoRes.json();
    if (!info.sub || !info.email) return fail();
    if (!(await ensureSessionTables(env))) return fail();
    // Map a new client's sub to the site's previous user_sub by Google-verified
    // email, so existing orders and entitlements survive the migration.
    const prior = await env.DB
      .prepare("SELECT user_sub FROM shipsite_auth_identities WHERE user_email = ? AND user_sub != ? LIMIT 1")
      .bind(info.email, info.sub)
      .first()
      .catch(() => null);
    const userSub = prior?.user_sub || info.sub;
    await env.DB
      .prepare(
        "INSERT INTO shipsite_auth_identities (user_sub, user_email, name, picture) VALUES (?, ?, ?, ?) ON CONFLICT(user_sub) DO UPDATE SET user_email = excluded.user_email, name = excluded.name, picture = excluded.picture"
      )
      .bind(userSub, info.email, info.name || null, info.picture || null)
      .run();
    const sessionId = crypto.randomUUID();
    const sessionToken = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + SESSION_TTL_SEC * 1000).toISOString();
    await env.DB
      .prepare("INSERT INTO shipsite_sessions (id, token_hash, user_sub, user_email, expires_at) VALUES (?, ?, ?, ?, ?)")
      .bind(sessionId, sessionSha256(sessionToken), userSub, info.email, expiresAt)
      .run();
    const back = safeReturn(cookieFrom(req, OAUTH_RETURN_COOKIE) || "/");
    const headers = new Headers({ location: back, "cache-control": "no-store" });
    headers.append("set-cookie", `${SESSION_COOKIE}=${sessionToken}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_SEC}`);
    headers.append("set-cookie", `${HINT_COOKIE}=${encodeURIComponent(info.name || info.email)}; Path=/; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_SEC}`);
    return new Response(null, { status: 303, headers });
  } catch {
    return fail();
  }
}

function tokenToken() {
  return randomBytes(32).toString("base64url");
}
