-- FAMIVERSE — Migration 0034 : missions des invités copiées d'un enfant de la famille
-- ✅ Décisions de Papa (19 déc. 2026) : l'invité reçoit automatiquement les mêmes missions et habitudes qu'un enfant choisi,
--   y compris celles ajoutées pendant le séjour.
ALTER TABLE guest_stay ADD COLUMN model_child_id INTEGER REFERENCES user(id);

-- Missions reçues par copie (retirées si l'enfant modèle ne les a plus).
CREATE TABLE guest_task (
  stay_id  INTEGER NOT NULL REFERENCES guest_stay(id),
  task_id  INTEGER NOT NULL REFERENCES task(id),
  PRIMARY KEY (stay_id, task_id)
);

-- Invités déjà créés : l'enfant de la famille le plus proche en âge devient leur modèle (rien à faire pour Papa).
UPDATE guest_stay SET model_child_id = (
  SELECT u.id FROM user u, user g
  WHERE g.id = guest_stay.child_id AND u.family_id = guest_stay.family_id AND u.role = 'child' AND u.status = 'active' AND u.guest_stay_id IS NULL
  ORDER BY abs(julianday(u.birth_date) - julianday(g.birth_date)), u.id LIMIT 1
) WHERE purged_at IS NULL AND model_child_id IS NULL;
