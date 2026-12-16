-- Offres temporaires (V1.1, décisions de Papa du 9 déc. 2026).
-- Deux sortes d'offres, toujours entre deux dates et pour des enfants choisis :
--  * « coins »  : pièces multipliées (×1,5, ×2 ou ×3, le parent choisit) sur toutes les missions, une catégorie ou des tâches choisies.
--                 Pas de cumul : avec une mission déléguée (déjà ×2) ou plusieurs offres, on garde le plus grand bonus.
--  * « reward » : une récompense de la boutique à prix réduit et/ou en quantité limitée.
-- Une offre arrêtée ne compte plus ; ce qui a déjà été validé ou demandé garde sa valeur.

CREATE TABLE offer (
  id            INTEGER PRIMARY KEY,
  family_id     INTEGER NOT NULL REFERENCES family(id),
  kind          TEXT    NOT NULL CHECK (kind IN ('coins','reward')),
  title         TEXT    NOT NULL CHECK (json_valid(title)),
  date_from     TEXT    NOT NULL CHECK (date(date_from) = date_from),
  date_to       TEXT    NOT NULL CHECK (date(date_to) = date_to),
  -- Pièces multipliées : multiplicateur en dixièmes (15 = ×1,5 ; 20 = ×2 ; 30 = ×3).
  multiplier_x10 INTEGER CHECK (multiplier_x10 IS NULL OR multiplier_x10 IN (15, 20, 30)),
  task_scope    TEXT    CHECK (task_scope IS NULL OR task_scope IN ('all','category','tasks')),
  category_id   INTEGER REFERENCES category(id),
  -- Boutique : récompense concernée, prix pendant l'offre, nombre d'exemplaires.
  reward_id     INTEGER REFERENCES reward(id),
  price         INTEGER CHECK (price IS NULL OR price > 0),
  quantity      INTEGER CHECK (quantity IS NULL OR quantity > 0),
  status        TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active','stopped')),
  created_by    INTEGER NOT NULL REFERENCES user(id),
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  stopped_at    TEXT,
  stopped_by    INTEGER REFERENCES user(id),
  CHECK (date_to >= date_from),
  CHECK ((status = 'stopped') = (stopped_at IS NOT NULL)),
  CHECK (kind <> 'coins' OR (multiplier_x10 IS NOT NULL AND task_scope IS NOT NULL AND reward_id IS NULL)),
  CHECK (kind <> 'coins' OR ((task_scope = 'category') = (category_id IS NOT NULL))),
  CHECK (kind <> 'reward' OR (reward_id IS NOT NULL AND multiplier_x10 IS NULL AND task_scope IS NULL AND (price IS NOT NULL OR quantity IS NOT NULL)))
);
CREATE INDEX idx_offer_family ON offer(family_id, status, date_from, date_to);

CREATE TABLE offer_child (
  offer_id INTEGER NOT NULL REFERENCES offer(id),
  child_id INTEGER NOT NULL REFERENCES user(id),
  PRIMARY KEY (offer_id, child_id)
);

-- Tâches choisies (task_scope = 'tasks').
CREATE TABLE offer_task (
  offer_id INTEGER NOT NULL REFERENCES offer(id),
  task_id  INTEGER NOT NULL REFERENCES task(id),
  PRIMARY KEY (offer_id, task_id)
);

CREATE TRIGGER trg_offer_final
BEFORE UPDATE ON offer
WHEN OLD.status = 'stopped'
BEGIN SELECT RAISE(ABORT, 'offer_is_final'); END;

-- Mission dont les pièces sont augmentées par une offre (NULL = valeur normale).
ALTER TABLE occurrence ADD COLUMN offer_id INTEGER REFERENCES offer(id);
-- Demande faite au prix ou dans le stock d'une offre.
ALTER TABLE reward_request ADD COLUMN offer_id INTEGER REFERENCES offer(id);
CREATE INDEX idx_reward_request_offer ON reward_request(offer_id, status);
