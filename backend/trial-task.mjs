// Server-only production measurement for trial tasks: one row per logical job
// in the existing shipsite_events table (backend/events.mjs persists browser
// events; this module is the only writer of trial_task rows).
//
// Rules kept here:
// - project is fixed (prj_fcb22d8f-679); the row id is
//   "evs_" + first 16 lowercase hex of SHA-256(UTF-8 JSON array
//   ["trial_task", projectId, stableJobId]), written with INSERT OR IGNORE so a
//   replay of the same job never creates a second row.
// - every field comes from the server-side settled record of the job: access
//   free/paid from the entitlement actually reserved (packs included), outcome
//   ok only when a usable result was delivered (else error), cost_micros the
//   actual total in USD millionths including retries, allowance the free limit
//   per 30 days, hit 1 once per account reaching it else 0, covered_from ISO
//   only while measurement has been continuous and complete. Anything the
//   server did not observe stays null — never inferred from the lane, page
//   copy, price or current plan.
// - rows carry no sid, account id or input data (aggregate server-side
//   measurement only, so consent and opt-out are respected).
// - POST /api/_site/events refuses trial_task with 400 (backend/events.mjs), so
//   a browser can never write one.
//
// Call this only from a server-side settlement point that reserved the
// entitlement and observed the job's delivery. This site's recording, trimming
// and export work runs entirely on the visitor's device: no server-side job
// runs, no entitlement is reserved per job and no server cost is incurred, so
// there is no trustworthy settlement point to call it from and no trial_task
// rows are invented here.

import { createHash } from "node:crypto";

export const TRIAL_PROJECT_ID = "prj_fcb22d8f-679";
export const TRIAL_TASK_NAME = "trial_task";

export function trialTaskId(projectId, stableJobId) {
  const key = JSON.stringify(["trial_task", String(projectId), String(stableJobId)]);
  return "evs_" + createHash("sha256").update(key, "utf8").digest("hex").slice(0, 16);
}

const isNonNegativeInt = (value) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

const isoOrNull = (value) => {
  if (typeof value !== "string" || !value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
};

export function trialTaskProps(env, job = {}) {
  const props = {
    access: job.access === "free" || job.access === "paid" ? job.access : null,
    outcome: job.outcome === "ok" || job.outcome === "error" ? job.outcome : null,
    cost_micros: isNonNegativeInt(job.costMicros) ? job.costMicros : null,
    allowance: isNonNegativeInt(job.allowanceFreeLimit30d) ? job.allowanceFreeLimit30d : null,
    hit: job.hit === 0 || job.hit === 1 ? job.hit : null,
    covered_from: isoOrNull(job.coveredFrom),
  };
  const version =
    env && typeof env.SHIPSITE_EVENT_VERSION === "string"
      ? env.SHIPSITE_EVENT_VERSION.trim()
      : "";
  if (version) props.site_version_id = version;
  return props;
}

export async function recordTrialTask(env, job = {}) {
  if (!env || !env.DB) throw new Error("trial_task: D1 binding DB missing");
  const projectId =
    job.projectId || (env && env.SHIPSITE_PROJECT_ID) || TRIAL_PROJECT_ID;
  if (projectId !== TRIAL_PROJECT_ID) {
    throw new Error("trial_task: project must be " + TRIAL_PROJECT_ID);
  }
  if (typeof job.stableJobId !== "string" || !job.stableJobId.trim()) {
    throw new Error("trial_task: stableJobId is required");
  }
  const id = trialTaskId(projectId, job.stableJobId);
  const path =
    typeof job.path === "string" && job.path.startsWith("/")
      ? job.path.slice(0, 300)
      : "/";
  const occurredAt = isoOrNull(job.occurredAt) || new Date().toISOString();
  const props = trialTaskProps(env, job);
  const result = await env.DB.prepare(
    "INSERT OR IGNORE INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, '')",
  )
    .bind(id, TRIAL_TASK_NAME, path, JSON.stringify(props), occurredAt)
    .run();
  const changes = result?.meta?.changes ?? result?.changes ?? 0;
  return { id, inserted: changes > 0, duplicate: changes === 0 };
}
