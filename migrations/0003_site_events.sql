-- First-party measurement rows read by Studio's data view and QA.
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '/',
  props TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL,
  sid TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_shipsites_events_occurred_at ON shipsite_events (occurred_at);
