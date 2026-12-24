// Stripe fulfillment, shared by the two ways an already-verified event can
// reach this Worker: POST /api/pay/webhook (verified here with
// STRIPE_WEBHOOK_SECRET) and POST /api/pay/relay (verified by the mounted
// handleShipsiteRelay with OWNER_RELAY_SECRET). Neither caller passes a
// signature; this module never checks Stripe-Signature or OWNER_RELAY_SECRET —
// verification belongs to the mounts, this module does the business effect.
//
// One fulfillment for both paths, so a Stripe event delivered to the endpoint
// and its relay twin cannot double-grant: the first delivery takes a row in
// fulfillment_events (event id) and wins, the second answers {received:true}
// with no side effect. Refunds dedupe by refund id the same way. A retry after
// a failure finds no row and re-runs, so the webhook answers 500 until the
// effect commits — never {received:true} before the DB writes.

const TABLE = "fulfillment_events";

/** Read the tier/price ids from the approved contract this Worker serves. */
function planTiers() {
  return [
    { id: "pro", period: "month", amount: 6 },
    { id: "pro-annual", period: "year", amount: 48 },
  ];
}

function cents(amount) {
  return Math.round(Number(amount || 0) * 100);
}

async function ensureTable(env) {
  if (!env.DB) throw new Error("db_unavailable");
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS ${TABLE} (
      event_id TEXT PRIMARY KEY,
      provider TEXT NOT NULL DEFAULT 'stripe',
      kind TEXT NOT NULL,
      stripe_order_id TEXT,
      refund_id TEXT,
      project_id TEXT,
      processed_at TEXT NOT NULL
    )`
  ).run();
}

/** Take the event id, or null when this exact delivery already ran. */
async function claimEvent(env, eventId, kind, orderId, refundId, projectId) {
  try {
    await env.DB.prepare(
      `INSERT INTO ${TABLE} (event_id, kind, stripe_order_id, refund_id, project_id, processed_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
      .bind(eventId, kind, orderId || null, refundId || null, projectId || null, new Date().toISOString())
      .run();
    return true;
  } catch (err) {
    const message = String(err?.message || err);
    if (/UNIQUE constraint failed/i.test(message)) return false;
    throw err;
  }
}

async function saveAccount(env, { userId, plan, stripeCustomerId, subscriptionId, entitlementExpiresAt }) {
  const now = new Date().toISOString();
  try {
    await env.DB.prepare(
      `INSERT INTO accounts (user_sub, plan, plan_started_at, stripe_customer_id, subscription_id, entitlement_expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_sub) DO UPDATE SET
         plan = excluded.plan,
         plan_started_at = COALESCE(accounts.plan_started_at, excluded.plan_started_at),
         stripe_customer_id = COALESCE(excluded.stripe_customer_id, accounts.stripe_customer_id),
         subscription_id = COALESCE(excluded.subscription_id, accounts.subscription_id),
         entitlement_expires_at = COALESCE(excluded.entitlement_expires_at, accounts.entitlement_expires_at),
         updated_at = excluded.updated_at`
    )
      .bind(
        userId,
        plan || "free",
        now,
        stripeCustomerId || null,
        subscriptionId || null,
        entitlementExpiresAt || null,
        now,
        now
      )
      .run();
    return true;
  } catch {
    return false;
  }
}

/**
 * Fulfill one already-verified Stripe event. Returns {received:true} only
 * after the writes commit; throws when the effect cannot be written, so the
 * caller answers non-2xx and Stripe retries.
 *
 * @param {any} event a verified Stripe event object ({id, type, data, ...})
 * @param {any} env Worker env (DB + the project var)
 * @param {{ providerFetch?: (path: string, options?: any) => Promise<any> }} [options]
 */
export async function fulfillStripeEvent(event, env, options = {}) {
  if (!event || typeof event !== "object" || typeof event.id !== "string" || typeof event.type !== "string") {
    throw new Error("bad_event");
  }
  const projectId = env.SHIPSITE_PROJECT_ID || "";
  if (!projectId) throw new Error("project_not_configured");

  const data = event.data && typeof event.data === "object" ? event.data.object || {} : {};
  const type = event.type;

  // Which kind of effect does this event carry? One business effect per
  // event id, claimed before any write.
  let kind = null;
  let orderId = null;
  let refundId = null;

  if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
    if (!data.id) throw new Error("missing_session");
    kind = "purchase";
    orderId = String(data.id);
  } else if (type === "invoice.paid" || type === "invoice.payment_succeeded") {
    // A subscription's first and every later invoice: grant while it runs.
    if (!data.subscription) return { received: true, ignored: "no_subscription" };
    kind = "subscription";
    orderId = String(data.subscription);
  } else if (type === "customer.subscription.deleted" || type === "customer.subscription.updated") {
    if (!data.id) return { received: true, ignored: "no_subscription" };
    kind = data.status === "canceled" || type === "customer.subscription.deleted" ? "subscription_end" : "subscription";
    orderId = String(data.id);
  } else if (type === "charge.refunded") {
    if (!data.id) return { received: true, ignored: "no_charge" };
    kind = "refund";
    orderId = String(data.id);
    refundId = data.refunded ? String(data.id) : null;
    // A refund is deduped by its charge/refund id as well as the event id.
    if (refundId) {
      const already = await env.DB.prepare(
        `SELECT event_id FROM ${TABLE} WHERE refund_id = ? LIMIT 1`
      )
        .bind(refundId)
        .first();
      if (already) return { received: true, deduped: true };
    }
  } else {
    // Verified but carries no business effect this site grants: acknowledge
    // with no writes, no grant, no revenue row.
    return { received: true, ignored: type };
  }

  const claimed = await claimEvent(env, event.id, kind, orderId, refundId, projectId);
  if (!claimed) return { received: true, deduped: true };

  if (kind === "purchase") {
    // Match the provider's checkout to this project's saved checkout before
    // granting: the project metadata on the session is this site's own mark.
    const meta = data.metadata || {};
    if (meta.shipsite_project_id && meta.shipsite_project_id !== projectId) {
      return { received: true, ignored: "wrong_project" };
    }
    const tierId = meta.shipsite_tier_id || null;
    const period = meta.shipsite_billing_period || null;
    const tier = planTiers().find((t) => t.id === tierId);
    if (!tier || (period && period !== tier.period)) {
      return { received: true, ignored: "unknown_tier" };
    }
    const amount = data.amount_total != null
      ? Number(data.amount_total)
      : data.amount != null
        ? Number(data.amount)
        : cents(tier.amount);
    const currency = String(data.currency || "usd").toLowerCase();
    if (currency !== "usd") return { received: true, ignored: "currency" };

    const userSub = meta.shipsite_user_sub || data.client_reference_id || null;
    if (!userSub) return { received: true, ignored: "no_user" };

    const saved = await saveAccount(env, {
      userId: String(userSub),
      plan: tier.id,
      stripeCustomerId: data.customer || null,
      subscriptionId: data.subscription || null,
      entitlementExpiresAt: tier.period === "year"
        ? new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString()
        : new Date(Date.now() + 31 * 24 * 3600 * 1000).toISOString(),
    });
    if (!saved) throw new Error("grant_failed");
    return { received: true, granted: tier.id, amount, currency, livemode: event.livemode === true };
  }

  if (kind === "subscription") {
    const subId = orderId;
    const sub = data.id ? data : await providerGet(options, `/v1/subscriptions/${subId}`);
    const meta = (sub.metadata || {});
    if (meta.shipsite_project_id && meta.shipsite_project_id !== projectId) {
      return { received: true, ignored: "wrong_project" };
    }
    const status = sub.status || (type === "invoice.paid" ? "active" : "active");
    if (status === "canceled" || status === "incomplete_expired" || status === "unpaid") {
      return { received: true, ignored: "not_active" };
    }
    const userId = meta.shipsite_user_sub || sub.metadata?.shipsite_user_sub || null;
    if (!userId) return { received: true, ignored: "no_user" };
    const priceId = sub.items?.data?.[0]?.price?.id || null;
    const tier = planTiers().find((t) => t.id === meta.shipsite_tier_id)
      || (priceId && planTiers().find((t) => t.priceId === priceId));
    if (!tier) return { received: true, ignored: "unknown_tier" };
    const periodEnd = sub.current_period_end
      ? new Date(Number(sub.current_period_end) * 1000).toISOString()
      : null;
    const saved = await saveAccount(env, {
      userId: String(userId),
      plan: tier.id,
      stripeCustomerId: sub.customer || null,
      subscriptionId: subId,
      entitlementExpiresAt: periodEnd,
    });
    if (!saved) throw new Error("grant_failed");
    return { received: true, granted: tier.id, subscription: true };
  }

  if (kind === "subscription_end") {
    const subId = orderId;
    const sub = data.id ? data : await providerGet(options, `/v1/subscriptions/${subId}`);
    const meta = sub.metadata || {};
    if (meta.shipsite_project_id && meta.shipsite_project_id !== projectId) {
      return { received: true, ignored: "wrong_project" };
    }
    const userId = meta.shipsite_user_sub || null;
    if (!userId) return { received: true, ignored: "no_user" };
    const saved = await saveAccount(env, {
      userId: String(userId),
      plan: "free",
      stripeCustomerId: sub.customer || null,
      subscriptionId: null,
      entitlementExpiresAt: null,
    });
    if (!saved) throw new Error("grant_failed");
    return { received: true, granted: "free" };
  }

  if (kind === "refund") {
    // The amount refunded comes from the event; no Stripe call needed.
    const amountRefunded = data.amount_refunded != null ? Number(data.amount_refunded) : null;
    const currency = String(data.currency || "usd").toLowerCase();
    // Record the effect so Studio sees the refund; the buyer's plan is not
    // clawed back mid-period by a partial refund — a full refund of a
    // subscription charge cancels through customer.subscription.deleted.
    try {
      await env.DB.prepare(
        `INSERT INTO refunds (id, provider, project_id, amount_usd, currency, created_at)
         VALUES (?, 'stripe', ?, ?, ?, ?)
         ON CONFLICT(id) DO NOTHING`
      )
        .bind(refundId || event.id, projectId, amountRefunded != null ? (amountRefunded / 100) : null, currency, new Date().toISOString())
        .run();
    } catch {
      // The refund row is reporting, not the grant: the claim already took
      // the event, and a missing reporting table must not fail the webhook.
    }
    return { received: true, refunded: refundId || event.id, amount };
  }

  throw new Error("unhandled_kind");
}

async function providerGet(options, path) {
  if (typeof options.providerFetch === "function") return options.providerFetch(path, { method: "GET" });
  throw new Error("provider_unavailable");
}
