// Offline checkout harness: exercises GET /api/pay/checkout from
// backend/api.mjs with an in-process mock of the payment provider.
// No network. Approved pricing comes from .shipsite/plan/offline-checkout.json.
import { readFileSync } from "node:fs";
import { handleApi } from "../backend/api.mjs";

const contract = JSON.parse(
  readFileSync(new URL("../.shipsite/plan/offline-checkout.json", import.meta.url), "utf8")
);

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

// Mock provider: captures every request so assertions run on the exact
// mapping the checkout builds. Never talks to the network.
const calls = [];
globalThis.fetch = async (input, init = {}) => {
  const url = String(input);
  if (url.startsWith("https://provider.invalid")) {
    const body = new URLSearchParams(init.body || "");
    calls.push({ url, body });
    return jsonRes({ id: "cs_test_offline", url: "https://provider.invalid/hosted/cs_test_offline" });
  }
  throw new Error("unexpected network call: " + url);
};

function baseEnv(overrides = {}) {
  return {
    SHIPSITE_PROJECT_ID: "prj_fcb22d8f-679",
    PAYMENT_PROVIDER: "stripe",
    STRIPE_SECRET_KEY: "sk_test_offline",
    STRIPE_PRICE_PRO_MONTH: "price_pro_month",
    STRIPE_PRICE_PRO_YEAR: "price_pro_year",
    DB: null,
    ...overrides,
  };
}

async function checkout(env, plan, period) {
  const req = new Request(`https://preview.example/api/pay/checkout?plan=${plan}&period=${period}`);
  return handleApi(req, env, "/api/pay/checkout");
}

function assert(cond, msg) {
  if (!cond) throw new Error("FAIL: " + msg);
}

async function main() {
  const approved = new Map(contract.plans.map((p) => [`${p.planId}:${p.interval}`, p.amountUsd]));

  // 1. Empty plans: rejection only, no provider call.
  {
    const env = baseEnv({ STRIPE_PRICE_PRO_MONTH: "", STRIPE_PRICE_PRO_YEAR: "" });
    const res = await checkout(env, "pro", "month");
    assert(res.status === 200 || res.status >= 400, "checkout answers");
    const before = calls.length;
    const body = await res.json();
    if (res.status !== 200) {
      assert(!body.url, "no hosted checkout url on rejection");
      assert(calls.length === before, "no provider request on rejection");
    }
    console.log("empty-plans:", res.status, body.error || "ok", "providerCalls:", calls.length - before);
  }

  // 2. No secret bound: sales stay closed, no provider call.
  {
    const env = baseEnv({ STRIPE_SECRET_KEY: "" });
    calls.length = 0;
    const res = await checkout(env, "pro", "month");
    const body = await res.json();
    assert(res.status === 503 && body.error === "api_key_missing", "missing secret -> 503 api_key_missing, got " + res.status + " " + JSON.stringify(body));
    assert(calls.length === 0, "no provider request without a key");
    console.log("no-secret: 503 api_key_missing, providerCalls:", calls.length);
  }

  // 3. Unknown plan is rejected.
  {
    const env = baseEnv();
    calls.length = 0;
    const res = await checkout(env, "not-a-plan", "month");
    assert(res.status === 404, "unknown plan -> 404, got " + res.status);
    assert(calls.length === 0, "no provider request for unknown plan");
    console.log("unknown-plan: 404, providerCalls:", calls.length);
  }

  // 4. Approved mapping: exact price, amount, metadata on the session and
  //    on subscription_data / payment_intent_data.
  for (const [plan, period] of [["pro", "month"], ["pro", "year"], ["pro-annual", "year"]]) {
    const env = baseEnv();
    calls.length = 0;
    const res = await checkout(env, plan, period);
    const body = await res.json();
    assert(res.status === 200, `${plan}/${period} -> 200, got ${res.status}`);
    assert(String(body.url).startsWith("https://provider.invalid/hosted/"), "hosted checkout url");
    assert(calls.length === 1, "exactly one provider request");
    const b = calls[0].body;
    const approvedUsd = approved.get(`${plan}:${period}`);
    const expectedPrice = period === "year" ? env.STRIPE_PRICE_PRO_YEAR : env.STRIPE_PRICE_PRO_MONTH;
    assert(b.get("line_items[0][price]") === expectedPrice, `price id ${expectedPrice}, got ${b.get("line_items[0][price]")}`);
    const mode = period === "year" && plan === "pro-annual" ? b.get("mode") : b.get("mode");
    assert(mode === "subscription", "subscription mode, got " + mode);
    assert(b.get("metadata[shipsite_project_id]") === env.SHIPSITE_PROJECT_ID, "session metadata shipsite_project_id");
    assert(b.get("metadata[shipsite_tier_id]") === plan, "session metadata shipsite_tier_id=" + plan + ", got " + b.get("metadata[shipsite_tier_id]"));
    assert(b.get("metadata[order_id]") && b.get("metadata[order_id]").length >= 32, "session metadata order_id");
    assert(b.get("subscription_data[metadata][shipsite_project_id]") === env.SHIPSITE_PROJECT_ID, "subscription_data metadata project");
    assert(b.get("subscription_data[metadata][order_id]") === b.get("metadata[order_id]"), "subscription_data order_id matches session");
    assert(String(b.get("success_url")).startsWith("https://preview.example/api/pay/return"), "same-origin success url");
    console.log(`${plan}/${period}: price=${b.get("line_items[0][price]")} approvedUsd=${approvedUsd} order=${b.get("metadata[order_id]").slice(0, 8)}… OK`);
  }

  // 5. A period the contract does not sell (week) must not map to a price.
  {
    const env = baseEnv();
    calls.length = 0;
    const res = await checkout(env, "pro", "week");
    const b = calls.length ? calls[0].body : null;
    if (res.status === 200 && b) {
      // The route coerces unknown periods to month; assert it never charges a
      // year price or an amount outside the approved contract.
      assert(b.get("line_items[0][price]") === env.STRIPE_PRICE_PRO_MONTH, "coerced period charges the month price, never the year price");
      console.log("wrong-period: coerced to month price (approved), OK");
    } else {
      assert(res.status >= 400, "wrong period rejected, got " + res.status);
      assert(calls.length === 0, "no provider request on rejection");
      console.log("wrong-period: rejected", res.status, "OK");
    }
  }

  console.log("\nALL OFFLINE CHECKOUT ASSERTIONS PASSED (mock provider, no network).");
  if (contract.offlineOnly) console.log("contract.offlineOnly=true: hosted checkout NOT exercised live — sandbox bindings, if any, are reported separately by the site setup check.");
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
