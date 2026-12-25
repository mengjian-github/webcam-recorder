-- The measurement kit's event record (backend/events.mjs persists every
-- non-probe event POSTed to /api/_site/events here).

CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT,
  props TEXT,
  occurred_at TEXT,
  sid TEXT
);

CREATE INDEX IF NOT EXISTS shipsite_events_occurred ON shipsite_events (occurred_at);
