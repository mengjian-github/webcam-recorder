// The measurement kit's reporting endpoint (lib/shipsite-events.ts posts the
// payload { name, path, props, sid } or { events: [...] } here as JSON).
// Non-probe events are persisted to D1 shipsite_events for platform first-party
// sync; probe and automated test events are acknowledged without storage.

const NAME = /^[a-z][a-z0-9_]{0,39}$/;

// Names only the Worker's own code may write (owner-accounts.md "Analytics";
// trial_task is the server-only settlement row in backend/trial-task.mjs).
// A browser can send anything, so these are refused with 400 and nothing is
// stored: a page-reported payment or trial outcome is not a server fact.
const SERVER_ONLY = new Set([
  "trial_task",
  "purchase",
  "refund",
  "paid_task",
  "checkout_started",
  "checkout_completed",
  "checkout_expired",
  "checkout_error",
  "payment_failed",
]);

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function rowId() {
  const h = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  return "evt_" + h;
}

export async function handleEvents(request, env) {
  if (request.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405);
  }
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return json({ error: "bad_request" }, 400);
  }
  const single = typeof payload.name === "string";
  const batch = Array.isArray(payload.events);
  if (!single && !batch) {
    return json({ error: "bad_request" }, 400);
  }
  const events = single ? [payload] : payload.events.slice(0, 50);
  for (const event of events) {
    if (!event || typeof event !== "object" || typeof event.name !== "string" || !NAME.test(event.name)) {
      return json({ error: "bad_request" }, 400);
    }
    if (SERVER_ONLY.has(event.name)) {
      return json({ error: "server_only_event" }, 400);
    }
  }
  const keep = events.filter((event) => !(event.props && event.props.probe === 1));
  const received = keep.length;
  if (!received || !env || !env.DB) {
    return json({ ok: true, received }, 202);
  }
  const now = new Date().toISOString();
  const stmts = keep.map((event) => {
    const path = typeof event.path === "string" && event.path.startsWith("/") ? event.path.slice(0, 300) : "/";
    const sid = typeof event.sid === "string" ? event.sid.slice(0, 64) : "";
    let props = "{}";
    try { props = JSON.stringify(event.props && typeof event.props === "object" ? event.props : {}); } catch {}
    return env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(rowId(), event.name, path, props, now, sid);
  });
  try {
    await env.DB.batch(stmts);
  } catch {
    return json({ ok: true, received: 0 }, 202);
  }
  return json({ ok: true, received });
}
