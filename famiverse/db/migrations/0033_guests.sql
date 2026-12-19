-- FAMIVERSE — Migration 0033 : enfants et parents invités
-- ✅ Décisions de Papa (19 déc. 2026) : un administrateur choisit la date de début et de fin du séjour ;
--   l'enfant invité participe comme les autres (télé comprise), sans oublis ni pénalités, avec sa boutique à lui ;
--   le parent invité voit et valide seulement son enfant ; ticket « Bravo » avant le départ (matin, veille au soir ou à la main) ;
--   un mois après la fin, le séjour est effacé.

CREATE TABLE guest_stay (
  id                 INTEGER PRIMARY KEY,
  family_id          INTEGER NOT NULL REFERENCES family(id),
  child_id           INTEGER NOT NULL REFERENCES user(id),
  parent_id          INTEGER REFERENCES user(id),
  date_from          TEXT    NOT NULL CHECK (date(date_from) = date_from),
  date_to            TEXT    NOT NULL CHECK (date(date_to) = date_to),
  ticket             TEXT    NOT NULL DEFAULT 'morning' CHECK (ticket IN ('morning','evening','manual')),
  ticket_printed_at  TEXT,
  purged_at          TEXT,
  created_by         INTEGER REFERENCES user(id),
  created_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  CHECK (date_to >= date_from)
);
CREATE INDEX idx_guest_stay_family ON guest_stay(family_id, purged_at);

-- L'enfant invité et son parent portent le numéro du séjour (NULL pour la famille).
ALTER TABLE user ADD COLUMN guest_stay_id INTEGER REFERENCES guest_stay(id);

-- Boutique des invités (friandises…), séparée de celle de la famille.
ALTER TABLE reward ADD COLUMN for_guests INTEGER NOT NULL DEFAULT 0 CHECK (for_guests IN (0,1));
