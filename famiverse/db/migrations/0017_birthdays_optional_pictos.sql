-- 0017 (V1.2) : missions facultatives, anniversaires (famille et proches, bonus, cadeaux), pictogrammes et photos des missions.

-- Mission facultative : pas de pénalité si elle n'est pas faite (décision de Papa du 9 déc. 2026). Toutes les existantes restent obligatoires.
ALTER TABLE task ADD COLUMN optional INTEGER NOT NULL DEFAULT 0 CHECK (optional IN (0,1));
-- Pictogramme (emoji) choisi par le parent ; NULL = proposé automatiquement. Photo facultative (chemin relatif à uploads/).
ALTER TABLE task ADD COLUMN picto TEXT CHECK (picto IS NULL OR length(picto) BETWEEN 1 AND 16);
ALTER TABLE task ADD COLUMN photo_path TEXT;

-- Facultative pour ce jour-là : mission facultative, ou jour d'anniversaire de l'enfant (sauf « Hygiène et autonomie »).
ALTER TABLE occurrence ADD COLUMN optional INTEGER NOT NULL DEFAULT 0 CHECK (optional IN (0,1));

-- Anniversaires des proches (grands-parents, oncles, cousins…). Année facultative. Archivés, jamais supprimés.
CREATE TABLE family_birthday (
  id          INTEGER PRIMARY KEY,
  family_id   INTEGER NOT NULL REFERENCES family(id),
  name        TEXT    NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
  relation    TEXT    CHECK (relation IS NULL OR length(relation) <= 60),
  month       INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  day         INTEGER NOT NULL CHECK (day BETWEEN 1 AND 31),
  year        INTEGER CHECK (year IS NULL OR year BETWEEN 1900 AND 2100),
  created_by  INTEGER NOT NULL REFERENCES user(id),
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  archived_at TEXT
);
CREATE INDEX idx_family_birthday ON family_birthday(family_id, archived_at);

-- Cadeau d'anniversaire de l'enfant : +50 pièces et +100 XP, une fois par an.
CREATE TABLE birthday_bonus (
  child_id       INTEGER NOT NULL REFERENCES user(id),
  year           INTEGER NOT NULL,
  coins_entry_id INTEGER REFERENCES ledger_entry(id),
  xp_entry_id    INTEGER REFERENCES ledger_entry(id),
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  PRIMARY KEY (child_id, year)
);

-- Pièces offertes par un frère ou une sœur le jour de l'anniversaire, avec un petit mot.
CREATE TABLE birthday_gift (
  id              INTEGER PRIMARY KEY,
  family_id       INTEGER NOT NULL REFERENCES family(id),
  from_child_id   INTEGER NOT NULL REFERENCES user(id),
  to_child_id     INTEGER NOT NULL REFERENCES user(id),
  coins           INTEGER NOT NULL CHECK (coins > 0),
  message         TEXT    CHECK (message IS NULL OR length(message) <= 200),
  debit_entry_id  INTEGER NOT NULL UNIQUE REFERENCES ledger_entry(id),
  credit_entry_id INTEGER NOT NULL UNIQUE REFERENCES ledger_entry(id),
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  CHECK (from_child_id <> to_child_id)
);
CREATE INDEX idx_birthday_gift_to ON birthday_gift(to_child_id, created_at);

-- Notifications « c'est aujourd'hui » déjà envoyées (une fois par personne et par an).
CREATE TABLE birthday_notice (
  family_id INTEGER NOT NULL REFERENCES family(id),
  key       TEXT    NOT NULL,   -- 'user:<id>' ou 'rel:<id>'
  year      INTEGER NOT NULL,
  sent_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  PRIMARY KEY (family_id, key, year)
);
