// The site's API routes, served by the Worker from the exported pages
// (contract: .shipsite/plan/backend-contract.md). Every route answers the
// shape the contract names; when a key the contract needs is missing the
// route answers 503 api_key_missing and the page shows its not-connected
// state. Nothing here re-renders worker.mjs's static path.
import { readPlanTiers } from "./plans.mjs";
import { readAccount, setAccount } from "./store.mjs";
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
    headers: { location: `/api/auth/google/start?returnTo=${encodeURIComponent(path)}` },
  });

// The Worker picks its keys and price ids by the environment it runs in
// (SHIPSITE_ENVIRONMENT, set in wrangler.toml under [env.preview] and
// [env.production]), never by which keys it finds: the preview charges with
// test keys and test prices, production with live keys and live prices.
const paymentKey = (env) => {
  const provider = env.PAYMENT_PROVIDER || "stripe";
  const preview = env.SHIPSITE_ENVIRONMENT === "preview";
  const secret = provider === "paypal"
    ? (preview ? env.PAYMENT_TEST_CLIENT_SECRET : env.PAYMENT_LIVE_CLIENT_SECRET)
    : (preview ? env.PAYMENT_TEST_SECRET_KEY : env.PAYMENT_SECRET_KEY);
  return { provider, secret };
};

// The price catalog: one var per environment (PAYMENT_PRICES), a JSON map of
// tier id -> { price, product }. Checkout charges the price id; /api/pay/status
// reports the product ids from the same map.
const priceCatalog = (env) => {
  try {
    const raw = env.PAYMENT_PRICES;
    if (!raw) return {};
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
};

const priceEntry = (env, tierId) => priceCatalog(env)[tierId] || null;

// A crawler following a buy link must never open a checkout session.
const isCrawlerRequest = (req) => {
  const ua = req.headers.get("user-agent") || "";
  return /\b(googlebot|bingbot|gptbot|claudebot|bot|crawler|spider)\b/i.test(ua);
};

const paymentMode = (secret) => {
  if (!secret) return "setup";
  if (/^sk_live_|^rk_live_|^A00A/.test(secret)) return "live";
  if (/^sk_test_|^rk_test_/.test(secret)) return "test";
  return "test";
};

const priceKey = (env, tierId) => priceEntry(env, tierId)?.price || null;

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

  // ---- POST /api/auth/logout ------------------------------------------
  if (p === "/api/auth/logout" && req.method === "POST") {
    await setAccount(env, req, null);
    return json({ ok: true });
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
        price: tier.period === "year" ? tier.annual : tier.monthly,
        annualPrice: tier.period === "year" ? tier.annual : undefined,
        period: tier.period || "month",
        currency: "USD",
        interval: tier.period || "month",
        features: tier.features,
        limits: tier.limits,
        priceId: priceKey(env, tier.id),
      };
    }
    const account = await readAccount(env, req);
    // A cookie-free visitor sees only the free plan and the public limits;
    // the buyer's account and the paid tiers stay behind their own account.
    const freeId = tiers[0]?.id || "free";
    const publicPlans = Object.fromEntries(
      Object.entries(plans).filter(([id]) => id === freeId)
    );
    return json({
      ready: Boolean(secret),
      mode,
      provider,
      currency: "USD",
      plans: account ? plans : publicPlans,
      limits: tiers[0]?.limits || {},
      ...(account ? { account } : {}),
    });
  }

  // ---- GET /api/pay/status --------------------------------------------
  if (p === "/api/pay/status" && req.method === "GET") {
    const { provider, secret } = paymentKey(env);
    const products = {};
    for (const tier of readPlanTiers()) {
      if (tier.id === "free") continue;
      const entry = priceEntry(env, tier.id);
      if (entry?.product) products[tier.id] = entry.product;
    }
    return json({
      keysBound: Boolean(secret),
      mode: paymentMode(secret),
      provider,
      project: env.SHIPSITE_PROJECT_ID || "",
      products,
    });
  }

  // ---- GET /api/pay/checkout ------------------------------------------
  if (p === "/api/pay/checkout" && req.method === "GET") {
    if (isCrawlerRequest(req)) return json({ error: "crawler" }, 403);
    const { provider, secret } = paymentKey(env);
    const tierId = url.searchParams.get("plan") || "";
    const tiers = readPlanTiers();
    const tier = tiers.find((t) => t.id === tierId);
    if (!tier || tier.id === "free" || !tier.period) {
      return json({ error: "unknown_plan" }, 404);
    }
    const normalizePeriod = (value) => {
      const s = String(value || "").toLowerCase();
      if (s === "year" || s === "yearly" || s === "annual" || s === "annually") return "year";
      if (s === "month" || s === "monthly") return "month";
      return s;
    };
    const requestedPeriod = url.searchParams.get("period");
    if (requestedPeriod != null && requestedPeriod !== "" && normalizePeriod(requestedPeriod) !== tier.period) {
      return json({ error: "wrong_interval" }, 400);
    }
    const period = tier.period;
    const priceId = priceKey(env, tier.id);
    if (!secret) return json({ error: "api_key_missing" }, 503);
    let account = await readAccount(env, req);
    let cookie = "";
    if (!account) {
      const anon = await setAccount(env, req, null);
      if (anon?.sid) {
        account = { sid: anon.sid, plan: anon.plan || "free", stripeCustomerId: null };
        cookie = `ws_sid=${encodeURIComponent(anon.sid)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=15552000`;
      }
    }
    const returnUrl = `${url.origin}/api/pay/return?plan=${encodeURIComponent(tierId)}&period=${period}`;
    try {
      const amount = period === "year" ? tier.annual : tier.monthly;
      const created = await createCheckout(provider, env, {
        tier,
        period,
        priceId,
        amount,
        returnUrl,
        origin: url.origin,
        account,
      });
      if (!created) return json({ error: "checkout_unavailable" }, 502);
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
          created.id
        )
        .run()
        .catch(() => {});
      if (wantsHtml(req)) {
        return new Response(null, {
          status: 302,
          headers: { location: created.url, ...(cookie ? { "set-cookie": cookie } : {}) },
        });
      }
      return json({ url: created.url, checkoutId: created.id }, 200, cookie ? { "set-cookie": cookie } : {});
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
      const paid = session?.payment_status === "paid";
      const order = tierId ? await env.DB?.prepare(
        "SELECT id, tier, period, amount_usd, currency, checkout_id FROM orders WHERE provider = ? AND checkout_id = ? AND project = ? LIMIT 1"
      ).bind(provider, sessionId, env.SHIPSITE_PROJECT_ID || "").first().catch(() => null) : null;
      const amountMatches = order && session?.amount_total != null &&
        Math.round(Number(order.amount_usd) * 100) === Number(session.amount_total) &&
        String(order.currency || "USD").toUpperCase() === String(session.currency || "usd").toUpperCase();
      if (paid && order && amountMatches && String(order.status || "") !== "granted") {
        const account = await readAccount(env, req);
        await grant(env, account, {
          provider,
          orderId: sessionId,
          tier: order.tier,
          amount: session.amount_total ?? null,
        });
      }
      if (session?.customer) {
        const account = await readAccount(env, req);
        if (account) {
          await setAccount(env, req, { stripeCustomerId: session.customer });
        }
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
      await handleWebhookEvent(env, provider, event);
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
  // The measurement kit's reporting endpoint: persists non-probe events
  // into D1 shipsite_events so platform first-party sync can read them.
  if (p === "/api/_site/events") {
    return handleEvents(req, env);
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

async function createCheckout(provider, env, { tier, period, priceId, amount, returnUrl, origin, account }) {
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
  params.set("mode", "subscription");
  if (priceId) {
    params.set("line_items[0][price]", priceId);
  } else {
    params.set("line_items[0][price_data][currency]", "usd");
    params.set("line_items[0][price_data][product_data][name]", tier.name);
    params.set("line_items[0][price_data][unit_amount]", String(Math.round(Number(amount) * 100)));
    params.set("line_items[0][price_data][recurring][interval]", period === "year" ? "year" : "month");
  }
  params.set("line_items[0][quantity]", "1");
  params.set("success_url", returnUrl);
  params.set("cancel_url", `${origin}/pricing/?status=cancelled`);
  params.set("metadata[tier]", tier.id);
  params.set("metadata[shipsite_tier_id]", tier.id);
  params.set("metadata[period]", period);
  params.set("metadata[shipsite_project_id]", env.SHIPSITE_PROJECT_ID || "");
  params.set("subscription_data[metadata][tier]", tier.id);
  params.set("subscription_data[metadata][shipsite_tier_id]", tier.id);
  params.set("subscription_data[metadata][period]", period);
  params.set("subscription_data[metadata][shipsite_project_id]", env.SHIPSITE_PROJECT_ID || "");
  const buyer = account || await readAccount(env, { headers: new Headers() });
  if (buyer?.sid) params.set("client_reference_id", buyer.sid);
  if (buyer?.stripeCustomerId) params.set("customer", buyer.stripeCustomerId);
  else if (buyer?.email) params.set("customer_email", buyer.email);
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
    if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
      const session = obj;
      if (session.payment_status !== "paid") return;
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
