// The measurement kit's reporting endpoint (lib/shipsite-events.ts posts the
// payload { name, path, props, sid } here as JSON, by fetch or sendBeacon).
// It answered 404 from the very first deploy of this site, which QA's
// tool-smoke flagged on all four tool pages: a visitor's own events were
// dropped and every browser logged a console error. The kit's contract is the
// page-side one: POST only, JSON body, `events` in the name is accepted, and
// anything unmeasurable is acknowledged with 200 (a 4xx makes the browser log
// a failed resource). Nothing here stores or forwards to a third party — the
// site is free-first, no analytics vendor key is connected, so a received
// count is acknowledged and dropped. Events from an automated browser arrive
// with props.probe = 1 (set in-page) and are likewise not counted.

const NAME = /^[a-z][a-z0-9_]{0,39}$/;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

/**
 * @param {Request} request
 * @returns {Promise<Response>|Response}
 */
export async function handleEvents(request) {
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
  const events = single ? [payload] : payload.events;
  for (const event of events) {
    if (!event || typeof event !== "object" || typeof event.name !== "string" || !NAME.test(event.name)) {
      return json({ error: "bad_request" }, 400);
    }
  }
  // Acknowledged: the kit reads only r.ok and cancels the body. Accepted
  // counts are dropped (no vendor is connected); probe events are never
  // counted even if a vendor is connected later.
  const received = events.filter((event) => !(event.props && event.props.probe === 1)).length;
  return json({ ok: true, received });
}
