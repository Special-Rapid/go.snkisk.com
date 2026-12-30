-- NULL preserves the opt-out of links issued before counting was announced.
ALTER TABLE links ADD COLUMN redirect_total INTEGER DEFAULT NULL;

CREATE TABLE IF NOT EXISTS redirect_days (
  day TEXT PRIMARY KEY,
  go_count INTEGER NOT NULL DEFAULT 0,
  sink_count INTEGER NOT NULL DEFAULT 0
);
