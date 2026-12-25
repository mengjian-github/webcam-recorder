-- First-party visit aggregate: one row per day per path, incremented by
-- backend/events.mjs for every non-probe page_view/visit event the
-- measurement kit reports to /api/_site/events. No ids, no referrers —
-- an anonymous count only, so the platform's first-party metrics can see
-- 「来访」 without a vendor.

CREATE TABLE IF NOT EXISTS visit_counts (
  day TEXT NOT NULL,
  path TEXT NOT NULL,
  events INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, path)
);
