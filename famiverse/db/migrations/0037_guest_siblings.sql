-- FAMIVERSE — Migration 0037 : plusieurs enfants invités dans un même séjour, avec un seul parent invité
-- ✅ Décisions de Papa (20 déc. 2026) : mêmes dates pour tous les enfants du séjour ; chaque enfant a son propre
--   « enfant modèle » ; un ticket « Bravo » par enfant ; on peut ajouter un frère ou une sœur à un séjour déjà créé.
-- guest_stay.child_id reste le premier enfant ; guest_stay.model_child_id et guest_stay.ticket_printed_at ne servent plus
-- (remplacés par les colonnes de guest_stay_child).

CREATE TABLE guest_stay_child (
  stay_id            INTEGER NOT NULL REFERENCES guest_stay(id),
  child_id           INTEGER NOT NULL UNIQUE REFERENCES user(id),
  model_child_id     INTEGER REFERENCES user(id),
  ticket_printed_at  TEXT,
  added_at           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  PRIMARY KEY (stay_id, child_id)
);
INSERT INTO guest_stay_child(stay_id, child_id, model_child_id, ticket_printed_at, added_at)
  SELECT id, child_id, model_child_id, ticket_printed_at, created_at FROM guest_stay;

-- Missions copiées : désormais enfant par enfant.
CREATE TABLE guest_task_new (
  stay_id   INTEGER NOT NULL REFERENCES guest_stay(id),
  child_id  INTEGER NOT NULL REFERENCES user(id),
  task_id   INTEGER NOT NULL REFERENCES task(id),
  PRIMARY KEY (child_id, task_id)
);
INSERT INTO guest_task_new(stay_id, child_id, task_id)
  SELECT g.stay_id, s.child_id, g.task_id FROM guest_task g JOIN guest_stay s ON s.id = g.stay_id;
DROP TABLE guest_task;
ALTER TABLE guest_task_new RENAME TO guest_task;
