ALTER TABLE links ADD COLUMN go_only INTEGER NOT NULL DEFAULT 0 CHECK (go_only IN (0,1));

CREATE TABLE IF NOT EXISTS issuance_policy (
  id INTEGER PRIMARY KEY CHECK (id=1),
  go_only INTEGER NOT NULL CHECK (go_only IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 0,
  change_id TEXT
);

INSERT OR IGNORE INTO issuance_policy (id,go_only) VALUES (1,0);

CREATE TRIGGER IF NOT EXISTS fixed_link_domain
BEFORE UPDATE OF go_only ON links
WHEN NEW.go_only < OLD.go_only
BEGIN
  SELECT RAISE(ABORT,'Cannot change an issued domain');
END;

CREATE TRIGGER IF NOT EXISTS require_current_domain
BEFORE INSERT ON links
WHEN NEW.go_only IS NOT (SELECT go_only FROM issuance_policy WHERE id=1)
BEGIN
  SELECT RAISE(ABORT,'Issuance policy mismatch');
END;

ALTER TABLE audience_entries ADD COLUMN go_only INTEGER NOT NULL DEFAULT 0 CHECK (go_only IN (0,1));

CREATE TRIGGER IF NOT EXISTS fixed_entry_domain
BEFORE UPDATE OF go_only ON audience_entries
WHEN NEW.go_only < OLD.go_only
BEGIN
  SELECT RAISE(ABORT,'Cannot remove an issued domain restriction');
END;

CREATE TRIGGER IF NOT EXISTS issue_entry_on_insert
AFTER INSERT ON audience_entries
BEGIN
  UPDATE audience_entries
  SET go_only=max(NEW.go_only,(SELECT go_only FROM issuance_policy WHERE id=1),
    (SELECT go_only FROM links WHERE id=NEW.parent_link_id))
  WHERE id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS issue_entry_on_update
AFTER UPDATE OF slug ON audience_entries
WHEN NEW.slug <> OLD.slug
BEGIN
  UPDATE audience_entries
  SET go_only=max(NEW.go_only,(SELECT go_only FROM issuance_policy WHERE id=1),
    (SELECT go_only FROM links WHERE id=NEW.parent_link_id))
  WHERE id=NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS issue_link_on_rename
AFTER UPDATE OF slug ON links
WHEN NEW.slug <> OLD.slug
BEGIN
  UPDATE links SET go_only=max(NEW.go_only,(SELECT go_only FROM issuance_policy WHERE id=1))
  WHERE id=NEW.id;
END;
