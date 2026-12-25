// The measurement kit's reporting endpoint (lib/shipsite-events.ts posts
// { name, path, props, sid } or { events: [...] } here as JSON, by fetch or
// sendBeacon). Rows are stored in D1 `shipsite_events` (DB binding), the table
// Studio's data view and QA read, plus a non-probe daily/path aggregate in
// `visit_counts`. Aggregate mode keeps sid empty and never stores query strings.

import siteConfig from "../lib/site-config.json" with { type: "json" };

const NAME = /^[a-z][a-z0-9_]{1,39}$/;
// Names the browser route never accepts: servers write these themselves.
const SERVER_ONLY = new Set([
  "purchase",
  "refund",
  "paid_task",
  "checkout_started",
  "checkout_completed",
  "checkout_expired",
  "payment_failed",
]);
const SESSION_MODE = siteConfig?.runtimePrivacy?.analytics === "session";
const DROPPED_PROPS = /^(?:sid|shipsite_sid|session_?id|test_run_id|testRunId|email|email_hash)$/i;
const FLAG_PROPS = ["self_test", "own_or_test", "ownOrTest", "is_test", "qa_probe", "synthetic", "test"];
const rateBuckets = new Map();

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function eventId(prefix = "evt_") {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return prefix + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function headerFlag(req, name) {
  const v = req.headers.get(name);
  return v === "1" || (v !== null && v !== "" && !/^(0|false)$/i.test(v));
}

function overRateLimit(req) {
  const key =
    req.headers.get("x-shipsite-qa-visit") ||
    req.headers.get("cf-connecting-ip") ||
    req.headers.get("x-forwarded-for") ||
    "anon";
  const now = Date.now();
  const windowMs = 60_000;
  const limit = 240;
  const entry = rateBuckets.get(key);
  if (!entry || now - entry.start > windowMs) {
    if (rateBuckets.size > 5000) rateBuckets.clear();
    rateBuckets.set(key, { start: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > limit;
}

function cleanProps(raw, probeHeader) {
  const props = {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      if (DROPPED_PROPS.test(k) || k === "__proto__" || k === "constructor") continue;
      if (typeof v === "boolean") props[k] = v;
      else if (typeof v === "number" && Number.isFinite(v)) props[k] = v;
      else if (typeof v === "string" && v.length <= 120) props[k] = v;
    }
  }
  // Mirror the kit's exclusion flags; probes are stored and marked, never counted as real visits.
  const isFlag = (v) => v === 1 || v === true || (typeof v === "string" && /^(1|true)$/i.test(v.trim()));
  if (
    isFlag(props.probe) ||
    FLAG_PROPS.some((k) => isFlag(props[k])) ||
    props.livemode === false ||
    props.livemode === 0 ||
    /^(false|0)$/i.test(String(props.livemode).trim()) ||
    /^(test|sandbox)$/i.test(String(props.mode).trim()) ||
    probeHeader
  ) {
    props.probe = 1;
  } else {
    delete props.probe;
  }
  return props;
}

function cleanPath(raw) {
  const p = typeof raw === "string" && raw.startsWith("/") ? raw : "/";
  return (p.split(/[?#]/)[0] || "/").slice(0, 200);
}

export async function handleEvents(request, env, ctx) {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { allow: "POST" } });
  }
  if (!env?.DB) return json({ ok: true });

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const list = Array.isArray(body?.events) ? body.events : [body];
  if (list.length > 50) return json({ error: "too_many_events" }, 400);

  const probeHeader = headerFlag(request, "x-shipsite-probe") || headerFlag(request, "x-shipsite-qa-visit");
  const prepared = [];
  for (const item of list) {
    const name = item?.name ?? item?.eventName ?? item?.event;
    if (typeof name !== "string" || !NAME.test(name)) return json({ error: "event_name_invalid" }, 400);
    if (SERVER_ONLY.has(name)) return json({ error: "event_reserved" }, 400);
    const props = cleanProps(item?.props, probeHeader);
    if (/^(probe|smoke|deploy_probe)_/i.test(name)) props.probe = 1;
    prepared.push({ name, path: cleanPath(item?.path), props });
  }

  if (prepared.length && overRateLimit(request)) return json({ error: "rate_limited" }, 429);

  const now = new Date();
  const occurredAt = now.toISOString();
  // Aggregate analytics keeps sid empty; session mode keeps it only when consent was given by the kit.
  const sidAllowed = SESSION_MODE;
  const stmts = [];
  for (const ev of prepared) {
    const rawSid = sidAllowed ? String(list.find((i) => (i?.name ?? i?.eventName ?? i?.event) === ev.name)?.sid || "") : "";
    stmts.push(
      env.DB.prepare(
        "INSERT OR IGNORE INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?1, ?2, ?3, ?4, ?5, ?6)"
      ).bind(eventId(), ev.name, ev.path, JSON.stringify(ev.props), occurredAt, rawSid.slice(0, 64))
    );
    if ((ev.name === "page_view" || ev.name === "visit") && propsIsRealVisit(ev.props)) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO visit_counts (day, path, events)
           VALUES (?1, ?2, 1)
           ON CONFLICT(day, path) DO UPDATE SET events = events + 1`
        ).bind(occurredAt.slice(0, 10), ev.path)
      );
    }
  }

  try {
    if (stmts.length) await env.DB.batch(stmts);
    // Occasional 90-day retention cleanup (runtime only, never in a migration).
    if (Math.random() < 0.02) {
      const cutoff = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString();
      const clean = env.DB.prepare("DELETE FROM shipsite_events WHERE occurred_at < ?1").bind(cutoff);
      if (ctx?.waitUntil) ctx.waitUntil(clean.run().catch(() => {}));
      else await clean.run().catch(() => {});
    }
  } catch {
    // Never break a page or beacon on a metrics write failure.
  }
  return json({ ok: true });
}

function propsIsRealVisit(props) {
  return props.probe !== 1;
}
