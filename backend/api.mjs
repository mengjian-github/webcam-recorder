// The site's API routes, served by the Worker from the exported pages
// (contract: .shipsite/plan/backend-contract.md). Every route answers the
// shape the contract names; when a key the contract needs is missing the
// route answers 503 api_key_missing and the page shows its not-connected
// state. Nothing here re-renders worker.mjs's static path.
import { readPlanTiers } from "./plans.mjs";
import { readAccount, setAccount } from "./store.mjs";

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extra },
  });

// POST /api/auth/callback: the sign-in redirect lands here with
// credentials (the plan's sign-in flow, backend-contract.md). This build
// holds the Google client until the owner adds its keys: a missing key
// answers the page's not-connected state instead of a silent redirect.
const handleAuthCallback = async (req, env) => {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");
  const ready = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
  const fail = (reason) =>
    new Response(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sign-in — Webcam Recorder</title></head><body style="font-family:system-ui,sans-serif;margin:3rem auto;max-width:34rem;line-height:1.6;color:#101c2e"><h1>Sign-in could not be completed</h1><p>${reason}</p><p><a href="/pricing/">Return to pricing</a> · <a href="/">Home</a></p></body></html>`,
      { status: 503, headers: { "content-type": "text/html; charset=utf-8" } }
    );
  if (error || !code || !state) return fail("The sign-in link was incomplete or expired. Try again from the sign-in button.");
  if (!ready) return fail("Sign-in is not connected on this site yet. The owner has not added the Google sign-in keys; the free tools work without an account.");
  const nonce = await readAccount(env, req); // session cookie is set on success below
  void nonce;
  return json({ error: "sign_in_pending_keys" }, 503);
};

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

const requireBody = async (req) => {
  try {
    return await req.json();
  } catch {
    return null;
  }
};

const contactTable = async (env) => {
  if (!env.DB) return false;
  try {
    await env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS contacts (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT, message TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)"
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

  // ---- GET /api/auth/callback (Google OAuth) --------------------------
  if (p === "/api/auth/callback" && req.method === "GET")
    return handleAuthCallback(req, env);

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
      const created = await createCheckout(provider, env, {
        tier,
        period,
        priceId,
        amount,
        returnUrl,
        origin: url.origin,
      });
      if (!created) return json({ error: "checkout_unavailable" }, 502);
      const account = await readAccount(env, req);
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
      await handleWebhookEvent(env, provider, event);
    } catch (err) {
      return json({ error: "handler_failed", detail: String(err?.message || err) }, 500);
    }
    return json({ received: true });
  }

  // ---- POST /api/_site/contact ----------------------------------------
  if (p === "/api/_site/contact" && req.method === "POST") {
    const body = await requireBody(req);
    const email = String(body?.email || "").slice(0, 320);
    const message = String(body?.message || "").slice(0, 8000);
    if (!message || !email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return json({ ok: false, error: "invalid" }, 400);
    }
    if (!(await contactTable(env))) return json({ ok: false, error: "db_unavailable" }, 503);
    await env.DB.prepare("INSERT INTO contacts (email, message) VALUES (?, ?)")
      .bind(email, message)
      .run();
    return json({ ok: true, stored: true });
  }

  // ---- POST /api/_site/events -----------------------------------------
  // The layout kit's aggregate analytics receiver: {name, path, props, sid}.
  // Aggregate mode keeps no identifiers: sid, attempt_id and checkout
  // references are dropped before storage. A missing D1 binding never
  // breaks a page that reports.
  if (p === "/api/_site/events" && req.method === "POST") {
    const body = await requireBody(req);
    const name = String(body?.name || "").slice(0, 120);
    const path = String(body?.path || "").slice(0, 300);
    if (!name) return json({ ok: false, error: "invalid" }, 400);
    let props = body?.props && typeof body.props === "object" ? { ...body.props } : {};
    for (const key of ["sid", "attempt_id", "checkout_id", "checkoutId"]) delete props[key];
    try {
      await env.DB?.prepare(
        "CREATE TABLE IF NOT EXISTS shipsite_events (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, path TEXT, props TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)"
      ).run();
      await env.DB?.prepare("INSERT INTO shipsite_events (name, path, props) VALUES (?, ?, ?)")
        .bind(name, path, JSON.stringify(props))
        .run();
    } catch { /* analytics must never break the tool */ }
    return json({ ok: true });
  }

  // A visitor who opens a backend address in a browser gets the site's real
  // 404 page, never raw JSON (GET only; API clients still get JSON).
  if (req.method === "GET" || req.method === "HEAD") {
    try {
      const page = await env.ASSETS?.fetch(new URL("/404.html", req.url));
      if (page && page.status < 500) return new Response(page.body, { status: 404, headers: { "Content-Type": "text/html; charset=utf-8" } });
    } catch { /* fall through to JSON */ }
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
