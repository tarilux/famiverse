-- 0022 : repas et courses (décisions de Papa du 11 déc. 2026, voir updates.md § 2).
-- Carnet de recettes, menu de la semaine (midi et soir), liste de courses partagée.

-- Recette : ajoutée par un parent ou un enfant de 9 ans et plus ; jamais effacée (archived_at).
CREATE TABLE recipe (
  id           INTEGER PRIMARY KEY,
  family_id    INTEGER NOT NULL REFERENCES family(id),
  title        TEXT    NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 80),
  category     TEXT    NOT NULL DEFAULT 'main' CHECK (category IN ('starter','main','dessert','drink','pastry','other')),
  servings     INTEGER CHECK (servings IS NULL OR servings BETWEEN 1 AND 50),
  prep_minutes INTEGER CHECK (prep_minutes IS NULL OR prep_minutes BETWEEN 1 AND 1440),
  ingredients  TEXT    NOT NULL CHECK (json_valid(ingredients)),   -- [{"qty": 2 | null, "unit": "kg" | null, "name": "Tomates"}]
  steps        TEXT    NOT NULL CHECK (json_valid(steps)),         -- ["Laver les tomates", …]
  created_by   INTEGER NOT NULL REFERENCES user(id),
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at   TEXT,
  archived_at  TEXT
);
CREATE INDEX idx_recipe_family ON recipe(family_id, archived_at);

-- Menu : un repas par jour et par moment (midi, soir) : une recette du carnet OU un texte libre.
CREATE TABLE meal_plan (
  family_id  INTEGER NOT NULL REFERENCES family(id),
  date       TEXT    NOT NULL CHECK (date(date) = date),
  slot       TEXT    NOT NULL CHECK (slot IN ('lunch','dinner')),
  recipe_id  INTEGER REFERENCES recipe(id),
  text       TEXT    CHECK (text IS NULL OR length(trim(text)) BETWEEN 1 AND 80),
  updated_by INTEGER NOT NULL REFERENCES user(id),
  updated_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  PRIMARY KEY (family_id, date, slot),
  CHECK ((recipe_id IS NULL) <> (text IS NULL))
);

-- Liste de courses : seuls les parents ajoutent, cochent et retirent ; un article retiré garde cleared_at.
CREATE TABLE shopping_item (
  id         INTEGER PRIMARY KEY,
  family_id  INTEGER NOT NULL REFERENCES family(id),
  name       TEXT    NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
  qty        REAL    CHECK (qty IS NULL OR (qty > 0 AND qty <= 100000)),
  unit       TEXT    CHECK (unit IS NULL OR length(unit) BETWEEN 1 AND 12),
  source     TEXT    NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','menu')),
  added_by   INTEGER NOT NULL REFERENCES user(id),
  added_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  checked_at TEXT,
  checked_by INTEGER REFERENCES user(id),
  cleared_at TEXT,
  CHECK ((checked_at IS NULL) = (checked_by IS NULL))
);
CREATE INDEX idx_shopping_family ON shopping_item(family_id, cleared_at);
