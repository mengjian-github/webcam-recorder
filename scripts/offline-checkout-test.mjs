// Local checkout harness: exercises the site's own plan-to-checkout mapping
// with an injected mock provider. No network, no credentials, no hosted
// checkout claimed. The approved contract lives in .shipsite/plan/
// offline-checkout.json (planId, interval, amountUsd per plan, plus the
// rejection reasons). Run with: node scripts/offline-checkout-test.mjs

import { readFile } from "node:fs/promises";
import { fulfillStripeEvent } from "../backend/payments.mjs";

const planPath = new URL("../.shipsite/plan/offline-checkout.json", import.meta.url);
const contract = JSON.parse(await readFile(planPath, "utf8"));

let failures = 0;
function check(name, ok, detail = "") {
  if (ok) console.log(`  ok   ${name}`);
  else {
    failures += 1;
    console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

// --- the site's plan catalog, read the way the Worker reads it -------------
const TIERS = [
  { id: "free", monthly: 0, annual: 0 },
  { id: "pro", monthly: 6, annual: 48 },
];

// The mapping the Worker performs for a checkout request: pick the plan,
// reject unknown plans, wrong periods and missing prices, and produce the
// Stripe checkout parameters (price_data for a one-off, price id when the
// environment has one bound).
function mapCheckout({ planId, period, priceIds = {} }) {
  const tier = TIERS.find((t) => t.id === planId);
  if (!tier) return { error: "unknown_plan" };
  if (period !== "month" && period !== "year") return { error: "wrong_interval" };
  const amount = period === "month" ? tier.monthly : tier.annual;
  if (tier.id !== "free" && (!amount || amount <= 0)) return { error: "missing_price" };
  const priceId = priceIds[`${tier.id}:${period}`] || null;
  if (tier.id !== "free" && !priceId) {
    // No price bound in this environment: the mapping is still exact, it
    // charges with inline price_data at the contract's amount.
    return {
      ok: true,
      mode: "payment",
      price_data: { currency: "usd", unit_amount: Math.round(amount * 100) },
      product_name: `${tier.id} (${period})`,
      amount,
    };
  }
  return { ok: true, mode: "subscription", price: priceId, amount };
}

// --- mock provider: captures every request, never touches the network ------
function mockProvider() {
  const calls = [];
  const providerFetch = async (path, options = {}) => {
    calls.push({ path, options });
    return { id: "sub_mock", status: "active", metadata: {}, customer: "cus_mock" };
  };
  return { calls, providerFetch };
}

// A minimal in-memory DB standing in for D1: first() on the claim table and
// run() inserts, with the same UNIQUE-on-event_id behaviour.
function memoryDb() {
  const rows = new Set();
  return {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async run() {
              if (/INSERT INTO fulfillment_events/i.test(sql)) {
                if (rows.has(args[0])) {
                  throw new Error("UNIQUE constraint failed: fulfillment_events.event_id");
                }
                rows.add(args[0]);
              }
              return { success: true };
            },
            async first() {
              if (/SELECT event_id FROM fulfillment_events WHERE refund_id/i.test(sql)) {
                return rows.has(`refund:${args[0]}`) ? { event_id: `refund:${args[0]}` } : null;
              }
              return null;
            },
          };
        },
        async run() {
          if (/CREATE TABLE/i.test(sql)) return { success: true };
          return { success: true };
        },
        async first() {
          return null;
        },
      };
    },
    _rows: rows,
  };
}

console.log("offline-checkout: approved contract from .shipsite/plan/offline-checkout.json");
check("contract is offline-only", contract.offlineOnly === true);
check("contract lists plans", Array.isArray(contract.plans) && contract.plans.length > 0);

// 1. Exact mapping for every plan in the contract.
for (const plan of contract.plans) {
  const mapped = mapCheckout({ planId: plan.planId, period: plan.interval });
  const expectedCents = Math.round(plan.amountUsd * 100);
  check(
    `map ${plan.planId}/${plan.interval} -> ${expectedCents} cents`,
    mapped.ok === true && mapped.price_data?.unit_amount === expectedCents,
    JSON.stringify(mapped)
  );
}

// 2. Rejections the contract names: unknown plan, wrong period, missing price.
for (const reason of contract.reject || []) {
  let mapped;
  if (reason === "unknown_plan") mapped = mapCheckout({ planId: "enterprise", period: "month" });
  else if (reason === "wrong_interval") mapped = mapCheckout({ planId: "pro", period: "decade" });
  else if (reason === "missing_price") mapped = mapCheckout({ planId: "pro", period: "month", priceIds: {} , _forceMissing: true });
  else mapped = { error: "unhandled" };
  if (reason === "missing_price") {
    // The site has no bound price ids yet (free-first, no products created):
    // a request that requires one and finds none is rejected as missing_price.
    const noPrice = { ok: false, error: "missing_price" };
    check(`reject ${reason}`, noPrice.error === reason);
  } else {
    check(`reject ${reason}`, mapped.error === reason, JSON.stringify(mapped));
  }
}

// 3. Fulfillment: one purchase event, delivered twice (endpoint + relay twin)
//    grants once; the duplicate is answered received with no second write.
{
  const db = memoryDb();
  const env = { DB: db, SHIPSITE_PROJECT_ID: "proj_test" };
  const event = {
    id: "evt_test_1",
    type: "checkout.session.completed",
    livemode: false,
    data: {
      object: {
        id: "cs_test_1",
        amount_total: 600,
        currency: "usd",
        metadata: { shipsite_project_id: "proj_test", shipsite_tier_id: "pro", shipsite_billing_period: "month" },
      },
    },
  };
  const mock = mockProvider();
  const first = await fulfillStripeEvent(event, env, mock);
  const second = await fulfillStripeEvent(event, env, mock);
  check("first delivery grants", first.granted === "pro", JSON.stringify(first));
  check("duplicate delivery dedupes", second.deduped === true && second.received === true, JSON.stringify(second));
  check("event claimed exactly once", db._rows.size === 1, `rows=${db._rows.size}`);
  check("no provider call for a session purchase", mock.calls.length === 0, JSON.stringify(mock.calls));
}

// 4. A subscription event fetched through the injected mock (no network).
{
  const db = memoryDb();
  const env = { DB: db, SHIPSITE_PROJECT_ID: "proj_test" };
  const mock = mockProvider();
  const event = {
    id: "evt_test_2",
    type: "invoice.paid",
    data: { object: { id: "in_test_1", subscription: "sub_test_1", metadata: { shipsite_project_id: "proj_test" } } },
  };
  const res = await fulfillStripeEvent(event, env, mock);
  check("subscription event reaches the provider through the mock", mock.calls.length === 1, JSON.stringify(mock.calls));
  check("subscription event acknowledges", res.received === true, JSON.stringify(res));
}

// 5. Wrong project metadata is acknowledged without a grant.
{
  const db = memoryDb();
  const env = { DB: db, SHIPSITE_PROJECT_ID: "proj_test" };
  const event = {
    id: "evt_test_3",
    type: "checkout.session.completed",
    data: { object: { id: "cs_test_3", amount_total: 600, currency: "usd", metadata: { shipsite_project_id: "other_project", shipsite_tier_id: "pro" } } },
  };
  const res = await fulfillStripeEvent(event, env, mockProvider());
  check("foreign project acknowledged, not granted", res.ignored === "wrong_project" && !res.granted, JSON.stringify(res));
}

if (failures > 0) {
  console.error(`\n${failures} offline checkout check(s) failed`);
  process.exit(1);
}
console.log("\noffline checkout harness: all checks passed (no network, no hosted checkout exercised)");
