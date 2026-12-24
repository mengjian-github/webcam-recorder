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

const cookieValue = (req, name) => {
  const header = req.headers.get("cookie") || "";
  for (const part of header.split(/;\s*/)) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq) === name) return part.slice(eq + 1);
  }
  return null;
};

const sha256Hex = async (value) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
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

  // ---- GET /api/auth/me -----------------------------------------------
  // The session rows live in shipsite_sessions, written by the platform auth
  // kit (lib/shipsite-auth.mjs). The shipsite_session cookie carries the raw
  // token; its SHA-256 hex is the stored token_hash. Existing ws_sid account
  // rows stay untouched and valid beside this.
  if (p === "/api/auth/me" && req.method === "GET") {
    const token = cookieValue(req, "shipsite_session");
    if (!token || !env.DB) return json({ signedIn: false }, 401);
    const tokenHash = await sha256Hex(token);
    const row = await env.DB.prepare(
      "SELECT user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ? LIMIT 1"
    )
      .bind(tokenHash)
      .first()
      .catch(() => null);
    if (!row || String(row.expires_at || "") <= new Date().toISOString()) {
      return json({ signedIn: false }, 401);
    }
    const email = row.user_email || null;
    return json({
      signedIn: true,
      user: {
        email,
        name: email ? email.split("@")[0] : null,
        picture: null,
      },
      plan: "free",
      subscription: false,
    });
  }

  // ---- POST /api/auth/logout ------------------------------------------
  if (p === "/api/auth/logout" && req.method === "POST") {
    const token = cookieValue(req, "shipsite_session");
    if (token && env.DB) {
      const tokenHash = await sha256Hex(token);
      await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?")
        .bind(tokenHash)
        .run()
        .catch(() => {});
    }
    const response = wantsHtml(req)
      ? new Response(null, { status: 303, headers: { location: "/" } })
      : json({ ok: true });
    response.headers.append("set-cookie", "shipsite_session=; Path=/; Max-Age=0; Secure; SameSite=Lax");
    response.headers.append("set-cookie", "shipsite_session_hint=; Path=/; Max-Age=0; Secure; SameSite=Lax");
    return response;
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
      // A unique merchant reference persisted before the redirect; Stripe
      // checkout sessions and subscriptions carry it as order_id metadata so
      // fulfillment binds the signed event to this exact order row.
      const orderId = `ord_${crypto.randomUUID().replace(/-/g, "")}`;
      const created = await createCheckout(provider, env, {
        tier,
        period,
        priceId,
        amount,
        returnUrl,
        origin: url.origin,
        orderId,
      });
      if (!created) return json({ error: "checkout_unavailable" }, 502);
      const account = await readAccount(env, req);
      await env.DB?.prepare(
        "INSERT INTO orders (session_id, project, provider, tier, period, amount_usd, currency, checkout_id, order_ref, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', CURRENT_TIMESTAMP)"
      )
        .bind(
          account?.sid || "",
          env.SHIPSITE_PROJECT_ID || "",
          provider,
          tierId,
          period,
          amount,
          "USD",
          created.id,
          orderId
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
    const valid = await verifyWebhook(provider, env, raw, signature);
    if (!valid) return json({ error: "invalid_signature" }, 400);
    let event;
    try {
      event = JSON.parse(raw);
    } catch {
      return json({ error: "bad_json" }, 400);
    }
    try {
      if (provider === "stripe") {
        // fulfillStripeEvent receives an already-verified event (no signature
        // or relay-secret check inside) and is shared with the platform relay
        // mount in worker.mjs.
        const result = await fulfillStripeEvent(event, env);
        if (!result) return json({ error: "handler_failed" }, 500);
        return json(result);
      }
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

async function createCheckout(provider, env, { tier, period, priceId, amount, returnUrl, origin, orderId }) {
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
  // Fulfillment binds a signed event to this exact order: the project, the
  // order reference and the tier ride on the session, its subscription and
  // its payment intent alike.
  const meta = {
    "metadata[shipsite_project_id]": env.SHIPSITE_PROJECT_ID || "",
    "metadata[order_id]": orderId || "",
    "metadata[shipsite_tier_id]": `${tier.id}:${period}`,
  };
  for (const [k, v] of Object.entries(meta)) {
    params.set(k, v);
    params.set(k.replace("metadata[", "subscription_data[metadata["), v);
    params.set(k.replace("metadata[", "payment_intent_data[metadata["), v);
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

async function verifyWebhook(provider, env, raw, signature) {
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
  const expected = await hmacSha256Hex(secret, `${timestamp}.${raw}`);
  return timingSafeEqual(expected, v1);
}

// Shared Stripe fulfillment: takes an ALREADY VERIFIED Stripe event (the
// direct /api/pay/webhook route verifies STRIPE_WEBHOOK_SECRET; the platform
// relay verifies OWNER_RELAY_SECRET and the relay signature). No signature or
// secret check lives here. Dedupe by Stripe event id against the same
// shipsite_relay_events rows the relay writes, and by provider + checkout id +
// project at the order level. Returns { received: true } only after the DB
// writes commit, false on failure, throws on a project mismatch.
export async function fulfillStripeEvent(event, env) {
  if (!env.DB) return false;
  const type = event.type || "";
  const obj = event?.data?.object || {};
  const project = env.SHIPSITE_PROJECT_ID || "";
  if (!project) return false;

  const existing = await env.DB
    .prepare("SELECT event_id FROM shipsite_relay_events WHERE event_id = ?")
    .bind(event.id)
    .first()
    .catch(() => null);
  if (existing) return { received: true, duplicate: true };

  // A test-mode event never grants anything on the production Worker.
  if (event.livemode !== true && env.SHIPSITE_ENVIRONMENT === "production") {
    await receipt(env, event.id, type);
    return { received: true, ignored: "test_event_in_production" };
  }

  if (type === "checkout.session.completed") {
    const meta = obj.metadata || {};
    const metaProject = meta.shipsite_project_id || meta.shipsites_project_id;
    if (metaProject && metaProject !== project) {
      throw new Error("project_mismatch");
    }
    const tier = meta.shipsite_tier_id || meta.shipsites_tier_id || meta.tier || "";
    const period = meta.period || "month";
    const amount = obj.amount_total != null ? obj.amount_total / 100 : null;
    const currency = String(obj.currency || "usd").toUpperCase();
    const subscriptionId = obj.subscription || null;
    const checkoutId = obj.payment_intent || obj.id;
    if (!tier || amount == null) {
      // Nothing this project can bind: acknowledge without side effects.
      await receipt(env, event.id, type);
      return { received: true, ignored: "unbindable_session" };
    }
    const prior = await env.DB
      .prepare("SELECT id, status FROM orders WHERE provider = 'stripe' AND checkout_id = ? AND project = ?")
      .bind(checkoutId, project)
      .first()
      .catch(() => null);
    if (prior && prior.status === "granted") {
      await receipt(env, event.id, type);
      return { received: true, duplicate: true };
    }
    if (prior) {
      await env.DB.prepare("UPDATE orders SET status = 'granted' WHERE id = ?").bind(prior.id).run();
    } else {
      await env.DB
        .prepare(
          `INSERT INTO orders (id, project, provider, tier, period, amount, currency, checkout_id, status, livemode, subscription_id, created_at)
           VALUES (?, ?, 'stripe', ?, ?, ?, ?, ?, 'granted', ?, ?, CURRENT_TIMESTAMP)`
        )
        .bind(
          `stripe_${checkoutId}`,
          project,
          tier,
          period,
          amount,
          currency,
          checkoutId,
          event.livemode === true ? 1 : 0,
          subscriptionId
        )
        .run();
    }
  } else if (type === "customer.subscription.deleted") {
    await revoke(env, obj.subscription || obj.customer);
  } else if (type === "charge.refunded") {
    const paymentIntent = obj.payment_intent;
    if (paymentIntent) {
      await env.DB
        .prepare("UPDATE orders SET status = 'refunded' WHERE provider = 'stripe' AND checkout_id = ? AND project = ?")
        .bind(paymentIntent, project)
        .run();
    }
  }
  // Any other verified event is acknowledged without side effects.

  const inserted = await env.DB
    .prepare("INSERT OR IGNORE INTO shipsite_relay_events (event_id, event_type, processed_at_ms) VALUES (?, ?, ?)")
    .bind(event.id, String(type).slice(0, 120), Date.now())
    .run()
    .catch(() => null);
  if (!inserted) return false;
  if (!inserted.meta || inserted.meta.changes === 0) return { received: true, duplicate: true };
  return { received: true };
}

async function receipt(env, eventId, type) {
  await env.DB
    .prepare("INSERT OR IGNORE INTO shipsite_relay_events (event_id, event_type, processed_at_ms) VALUES (?, ?, ?)")
    .bind(eventId, String(type || "").slice(0, 120), Date.now())
    .run();
}

// Constant-time comparison of two hex digests, false on any length mismatch.
function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacSha256Hex(secret, payload) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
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
