-- Périodes de pause (demande de Papa du 8 déc. 2026) : vacances, maladie, voyage…
-- Pendant la pause (dates comprises), les enfants choisis n'ont aucune mission ni habitude, et aucun oubli.
CREATE TABLE pause (
  id         INTEGER PRIMARY KEY,
  family_id  INTEGER NOT NULL REFERENCES family(id),
  date_from  TEXT    NOT NULL CHECK (date(date_from) = date_from),
  date_to    TEXT    NOT NULL CHECK (date(date_to) = date_to),
  reason     TEXT,
  created_by INTEGER NOT NULL REFERENCES user(id),
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  CHECK (date_from <= date_to)
);
CREATE INDEX idx_pause_family ON pause(family_id, date_to);

CREATE TABLE pause_child (
  pause_id INTEGER NOT NULL REFERENCES pause(id) ON DELETE CASCADE,
  child_id INTEGER NOT NULL REFERENCES user(id),
  PRIMARY KEY (pause_id, child_id)
);
CREATE INDEX idx_pause_child ON pause_child(child_id);
