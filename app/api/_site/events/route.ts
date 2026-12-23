// This route is served by the Worker (worker.mjs -> backend/api.mjs); the
// static export never runs it. It exists so the route is part of the site's
// tree and the build's route list matches the backend contract.
export const dynamic = "force-static";
export async function GET(): Promise<Response> {
  return new Response(JSON.stringify({ error: "served_by_worker" }), {
    status: 503,
    headers: { "content-type": "application/json" },
  });
}
export async function POST(): Promise<Response> {
  return GET();
}
