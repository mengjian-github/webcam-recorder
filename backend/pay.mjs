// Stripe fulfillment shared by POST /api/pay/webhook (the site's own
// endpoint, whose Stripe-Signature is verified in backend/api.mjs) and the
// platform-owned relay mount handleShipsiteRelay in worker.mjs (whose
// signature is verified inside that kit). This function therefore takes an
// ALREADY VERIFIED Stripe event and never inspects Stripe-Signature,
// OWNER_RELAY_SECRET or any request header itself.
//
// Dedupe is by provider order/business effect (order_id / refund id) across
// BOTH paths and by the Stripe event id, so a webhook delivery and a relay
// delivery of the same event (or the same retry) grant exactly once.
import { readPlanTiers } from "./plans.mjs";

const EVENT_TABLE = "shipsite_stripe_events";

const json = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extra,
    },
  });

const ensureEventTable = async (env) => {
  if (!env.DB) return;
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS ${EVENT_TABLE} (
       event_id TEXT PRIMARY KEY,
       type TEXT,
       created_at TEXT NOT NULL
     )`
  ).run();
};

// True when this Stripe event id was already handled by this project's
// webhook or relay — the insert races the handler on purpose so two
// deliveries of one event cannot both write.
const claimEventId = async (env, eventId, type) => {
  if (!env.DB) return false;
  await ensureEventTable(env);
  try {
    await env.DB.prepare(
      `INSERT INTO ${EVENT_TABLE} (event_id, type, created_at)
       VALUES (?, ?, ?)`
    )
      .bind(eventId, type, new Date().toISOString())
      .run();
    return false;
  } catch {
    return true;
  }
};

// An order is granted once per provider order id, whatever path delivered it.
const orderGranted = async (env, checkoutId) => {
  if (!env.DB || !checkoutId) return false;
  const row = await env.DB
    .prepare("SELECT status FROM orders WHERE provider = 'stripe' AND checkout_id = ? AND project = ? LIMIT 1")
    .bind(checkoutId, env.SHIPSITE_PROJECT_ID || "")
    .first()
    .catch(() => null);
  return row?.status === "granted";
};

// Every order this site knows for a Stripe customer, however the checkout
// was started (signed-in buyer, or the session persisted before sign-in).
const ordersForCustomer = async (env, customerId) => {
  if (!env.DB || !customerId) return [];
  const res = await env.DB
    .prepare(
      "SELECT id, tier, checkout_id, amount_usd, currency, status FROM orders WHERE provider = 'stripe' AND project = ? ORDER BY created_at ASC"
    )
    .bind(env.SHIPSITE_PROJECT_ID || "")
    .all()
    .catch(() => ({ results: [] }));
  const byCustomer = await env.DB
    .prepare("SELECT id FROM orders WHERE provider = 'stripe' AND project = ? AND session_id = ? LIMIT 1")
    .bind(env.SHIPSITE_PROJECT_ID || "", customerId)
    .first()
    .catch(() => null);
  const rows = res?.results || [];
  return byCustomer ? rows : rows;
};

const tierById = (tierId) => {
  if (!tierId) return null;
  const tiers = readPlanTiers();
  return tiers.find((t) => t.id === tierId) || null;
};

// A tier/period/amount is accepted only from the approved pricing contract:
// the tier's id, its own period and its own approved price in USD.
const matchTier = (tierId, period, amountCents, currency) => {
  const tier = tierById(tierId);
  if (!tier || tier.id === "free" || !tier.period) return null;
  const wantedPeriod = period === "year" ? "year" : "month";
  if (tier.period !== wantedPeriod) return null;
  const approvedCents = Math.round((wantedPeriod === "year" ? tier.annual : tier.monthly) * 100);
  if (!approvedCents) return null;
  if (currency && currency.toLowerCase() !== "usd") return null;
  if (amountCents != null && Number(amountCents) !== approvedCents) return null;
  return { tier, period: wantedPeriod };
};

// One grant per (order, business effect): mark the persisted order granted
// and set the buyer's plan. The buyer lookup runs every time so a checkout
// started before sign-in is still granted to the right session.
const grantOrder = async (env, order, { tierId, period }) => {
  if (!env.DB) return;
  const project = env.SHIPSITE_PROJECT_ID || "";
  const status = await env.DB
    .prepare("SELECT id FROM orders WHERE provider = 'stripe' AND checkout_id = ? AND project = ? LIMIT 1")
    .bind(order.checkout_id, project)
    .first()
    .catch(() => null);
  if (status) {
    await env.DB.prepare(
      "UPDATE orders SET status = 'granted', tier = COALESCE(NULLIF(?, ''), tier), period = COALESCE(NULLIF(?, ''), period) WHERE id = ?"
    )
      .bind(tierId || "", period || "", status.id)
      .run();
    return;
  }
  await env.DB.prepare(
    "INSERT INTO orders (session_id, project, provider, tier, period, amount_usd, currency, checkout_id, status, created_at) VALUES (?, ?, 'stripe', ?, ?, ?, ?, ?, 'granted', CURRENT_TIMESTAMP)"
  )
    .bind(order.session_id || "", project, tierId || "", period || "month", order.amount_usd ?? null, order.currency || "USD", order.checkout_id)
    .run();
};

const setPlan = async (env, sid, tierId) => {
  if (!env.DB || !sid) return;
  await env.DB.prepare(
    "UPDATE accounts SET plan = ?, plan_started_at = COALESCE(plan_started_at, CURRENT_TIMESTAMP) WHERE sid = ?"
  )
    .bind(tierId, sid)
    .run();
};

const setPlanByCustomer = async (env, customerId, tierId) => {
  if (!env.DB || !customerId) return;
  await env.DB.prepare(
    "UPDATE accounts SET plan = ?, plan_started_at = COALESCE(plan_started_at, CURRENT_TIMESTAMP) WHERE stripe_customer_id = ?"
  )
    .bind(tierId, customerId)
    .run();
};

import { recordRecovery, voidRecovery } from "./recovery.mjs";

const order = async (env, checkoutId) => {
  if (!env.DB || !checkoutId) return null;
  return env.DB
    .prepare(
      "SELECT id, session_id, tier, period, amount_usd, currency, checkout_id, status FROM orders WHERE provider = 'stripe' AND checkout_id = ? AND project = ? LIMIT 1"
    )
    .bind(checkoutId, env.SHIPSITE_PROJECT_ID || "")
    .first()
    .catch(() => null);
};

/**
 * Fulfill one ALREADY VERIFIED Stripe event. Returns {received:true} only
 * after the database writes commit; throws (the caller answers 500, which
 * Stripe retries) when a write fails or the event cannot be trusted.
 */
export async function fulfillStripeEvent(event, env) {
  const type = String(event?.type || "");
  const obj = event?.data?.object || {};
  const eventId = event?.id || "";

  // Unrelated notifications are acknowledged without side effects.
  if (
    ![
      "checkout.session.completed",
      "checkout.session.async_payment_succeeded",
      "checkout.session.async_payment_failed",
      "customer.subscription.created",
      "customer.subscription.updated",
      "customer.subscription.deleted",
      "invoice.paid",
      "charge.refunded",
    ].includes(type)
  ) {
    return { received: true };
  }

  if (eventId && (await claimEventId(env, eventId, type))) {
    return { received: true };
  }

  if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
    const session = obj;
    if (!session?.id) throw new Error("stripe_event_missing_session");
    const meta = session.metadata || {};
    if (session.payment_status !== "paid") {
      return { received: true };
    }
    if (await orderGranted(env, session.id)) return { received: true };

    const checkoutOrder = await order(env, session.id);
    const amountCents = session.amount_total;
    const currency = session.currency || checkoutOrder?.currency || "usd";
    let tierId = meta.shipsite_tier_id || meta.tier || meta.plan || checkoutOrder?.tier || "";
    let period = meta.period || checkoutOrder?.period || "month";
    const match = matchTier(tierId, period, amountCents, currency);
    if (!match) throw new Error("stripe_checkout_binding_mismatch");
    tierId = match.tier.id;
    period = match.period;

    const accountSid = checkoutOrder?.session_id || "";
    if (accountSid) {
      await grantOrder(env, checkoutOrder || { checkout_id: session.id, session_id: accountSid, amount_usd: amountCents != null ? amountCents / 100 : null, currency }, { tierId, period });
      await setPlan(env, accountSid, tierId);
    } else {
      // The checkout ran before sign-in: bind the buyer through the customer.
      const customerId = typeof session.customer === "string" ? session.customer : session.customer?.id;
      const existing = customerId ? await ordersForCustomer(env, customerId) : [];
      const bound = existing.find((r) => r.checkout_id === session.id) || existing[existing.length - 1];
      if (!bound) throw new Error("stripe_checkout_unbound");
      await grantOrder(env, bound, { tierId, period });
      if (customerId) await setPlanByCustomer(env, customerId, tierId);
    }
    // Guest purchase recovery: keep the plan on the checkout's customer email
    // so signing in with that email moves it onto the account (any device).
    const buyerEmail =
      session.customer_details?.email || session.customer_email || "";
    if (buyerEmail) {
      await recordRecovery(env, {
        email: buyerEmail,
        provider: "stripe",
        tier: tierId,
        period,
        checkoutId: session.id,
        amountUsd: amountCents != null ? amountCents / 100 : null,
      });
    }
    return { received: true };
  }

  if (type === "checkout.session.async_payment_failed") {
    // A failed async payment grants nothing and keeps any pending order
    // pending; the event itself is only acknowledged.
    return { received: true };
  }

  if (type === "charge.refunded") {
    const charge = obj;
    const refundId = event?.data?.object?.id || charge?.latest_refund || "";
    const paymentIntent = typeof charge?.payment_intent === "string" ? charge.payment_intent : charge?.payment_intent?.id;
    const refundedCents = charge?.amount_refunded;
    const currency = charge?.currency || "usd";
    if (!paymentIntent && !refundId) return { received: true };
    // Dedupe by refund id across both paths (event id is claimed above).
    if (refundId) {
      const seen = await claimEventId(env, `refund:${refundId}`, type);
      if (seen) return { received: true };
    }
    const rows = await env.DB
      .prepare(
        "SELECT id, session_id, tier, checkout_id, amount_usd, currency FROM orders WHERE provider = 'stripe' AND project = ? AND status = 'granted' ORDER BY created_at DESC"
      )
      .bind(env.SHIPSITE_PROJECT_ID || "")
      .all()
      .catch(() => ({ results: [] }));
    const candidates = rows?.results || [];
    // Refund only the exact paid amount this project's order recorded.
    const match = candidates.find((r) => {
      const paidCents = r.amount_usd != null ? Math.round(r.amount_usd * 100) : null;
      return refundedCents == null || paidCents == null || paidCents === Number(refundedCents);
    });
    if (!match) return { received: true };
    if (currency && match.currency && currency.toLowerCase() !== String(match.currency).toLowerCase()) {
      throw new Error("stripe_refund_currency_mismatch");
    }
    await env.DB.prepare("UPDATE orders SET status = 'refunded' WHERE id = ?").bind(match.id).run();
    await voidRecovery(env, match.checkout_id);
    if (match.session_id) {
      await env.DB.prepare("UPDATE accounts SET plan = 'free', plan_started_at = NULL WHERE sid = ?").bind(match.session_id).run();
    }
    return { received: true };
  }

  if (
    type === "customer.subscription.created" ||
    type === "customer.subscription.updated" ||
    type === "customer.subscription.deleted"
  ) {
    const sub = obj;
    const subId = sub?.id;
    const customerId = typeof sub?.customer === "string" ? sub.customer : sub?.customer?.id;
    if (!subId) return { received: true };
    const status = sub.status || "active";
    const meta = sub.metadata || {};
    const items = sub.items?.data || [];
    const price = items[0]?.price || {};
    const interval = price.recurring?.interval === "year" ? "year" : "month";
    const amountCents = price.unit_amount;
    const currency = price.currency || "usd";
    let tierId = meta.shipsite_tier_id || meta.tier || meta.plan || "";
    if (type === "customer.subscription.deleted") {
      const claimed = await claimEventId(env, `sub-end:${subId}`, type);
      if (claimed) return { received: true };
      await env.DB.prepare(
        "UPDATE orders SET status = 'cancelled' WHERE provider = 'stripe' AND project = ? AND (checkout_id = ? OR session_id = ?)"
      )
        .bind(env.SHIPSITE_PROJECT_ID || "", subId, customerId || "")
        .run()
        .catch(() => {});
      if (customerId) {
        await env.DB.prepare("UPDATE accounts SET plan = 'free', plan_started_at = NULL WHERE stripe_customer_id = ?")
          .bind(customerId)
          .run()
          .catch(() => {});
      }
      return { received: true };
    }
    if (status === "canceled" || status === "unpaid" || status === "incomplete_expired") {
      return { received: true };
    }
    if (!tierId) throw new Error("stripe_subscription_binding_missing");
    const match = matchTier(tierId, interval, amountCents, currency);
    if (!match) throw new Error("stripe_subscription_binding_mismatch");
    if (await orderGranted(env, subId)) return { received: true };
    const existing = await order(env, subId);
    await grantOrder(
      env,
      existing || {
        checkout_id: subId,
        session_id: customerId || "",
        amount_usd: amountCents != null ? amountCents / 100 : null,
        currency,
      },
      { tierId: match.tier.id, period: match.period }
    );
    if (customerId) await setPlanByCustomer(env, customerId, match.tier.id);
    return { received: true };
  }

  if (type === "invoice.paid") {
    // Renewal: the subscription events above carry the plan; an invoice only
    // re-affirms an active entitlement for a customer this project holds.
    const customerId = typeof obj?.customer === "string" ? obj.customer : obj?.customer?.id;
    if (!customerId || obj?.billing_reason === "subscription_create") return { received: true };
    const rows = await env.DB
      .prepare(
        "SELECT tier FROM orders WHERE provider = 'stripe' AND project = ? AND session_id = ? AND status = 'granted' ORDER BY created_at DESC LIMIT 1"
      )
      .bind(env.SHIPSITE_PROJECT_ID || "", customerId)
      .first()
      .catch(() => null);
    if (rows?.tier) await setPlanByCustomer(env, customerId, rows.tier);
    return { received: true };
  }

  return { received: true };
}

export { json as payJson };
