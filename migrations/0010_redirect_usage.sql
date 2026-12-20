-- NULL preserves the opt-out of links issued before counting was announced.
ALTER TABLE links ADD COLUMN redirect_total INTEGER DEFAULT NULL;
ALTER TABLE links ADD COLUMN redirect_host TEXT DEFAULT NULL
  CHECK (redirect_host IN ('go.snkisk.com','sinkaisoku.com'));

CREATE TABLE IF NOT EXISTS redirect_days (
  day TEXT PRIMARY KEY,
  go_count INTEGER NOT NULL DEFAULT 0,
  sink_count INTEGER NOT NULL DEFAULT 0
);

CREATE TRIGGER IF NOT EXISTS record_redirect
AFTER UPDATE OF redirect_host ON links
WHEN NEW.redirect_host IS NOT NULL
BEGIN
  INSERT INTO redirect_days(day,go_count,sink_count)
  VALUES(date('now','+9 hours'), NEW.redirect_host='go.snkisk.com', NEW.redirect_host='sinkaisoku.com')
  ON CONFLICT(day) DO UPDATE SET
    go_count=go_count+excluded.go_count, sink_count=sink_count+excluded.sink_count;
  UPDATE links SET redirect_host=NULL WHERE id=NEW.id;
  DELETE FROM redirect_days WHERE day < date('now','+9 hours','-29 days');
END;
