-- 0019 : FAMIVERSE TV (décisions de Papa du 10 déc. 2026) — écran de veille des box Android TV, en lecture seule.

-- Une box TV reliée à la famille : son code n'est montré qu'une fois au parent (on garde seulement son empreinte).
-- Retirée = ne voit plus rien (jamais supprimée, pour l'historique).
CREATE TABLE tv_device (
  id           INTEGER PRIMARY KEY,
  family_id    INTEGER NOT NULL REFERENCES family(id),
  name         TEXT    NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 40),
  token_hash   TEXT    NOT NULL UNIQUE,
  created_by   INTEGER NOT NULL REFERENCES user(id),
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  last_seen_at TEXT,
  revoked_at   TEXT
);
CREATE INDEX idx_tv_device_family ON tv_device(family_id);

-- Photos de la télé : un dossier à part (uploads/tv), distinct des photos des profils et des missions.
CREATE TABLE tv_photo (
  id          INTEGER PRIMARY KEY,
  family_id   INTEGER NOT NULL REFERENCES family(id),
  path        TEXT    NOT NULL UNIQUE,            -- chemin relatif dans /data/uploads (tv/…)
  caption     TEXT    CHECK (caption IS NULL OR length(caption) <= 80),
  taken_on    TEXT    CHECK (taken_on IS NULL OR date(taken_on) = taken_on),
  created_by  INTEGER NOT NULL REFERENCES user(id),
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX idx_tv_photo_family ON tv_photo(family_id);

-- Heure du coucher de l'enfant (HH:MM), pour le rappel à la télé 30 minutes avant.
ALTER TABLE user ADD COLUMN bedtime TEXT CHECK (bedtime IS NULL OR (length(bedtime) = 5 AND time(bedtime || ':00') = bedtime || ':00'));

-- Réglages de la télé : message des parents, heures du mode sombre (💡 18 h → 7 h).
INSERT OR IGNORE INTO setting(family_id, key, value)
  SELECT id, 'tv', '{"message":null,"messageAt":null,"darkFrom":"18:00","darkTo":"07:00"}' FROM family;
