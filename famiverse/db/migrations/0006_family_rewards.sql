-- 0006 : chaque famille reçoit sa propre copie du catalogue initial de récompenses,
-- pour pouvoir en modifier librement les noms et les prix. Le catalogue de base reste intact.
INSERT INTO reward(family_id, category_id, title, description, cost_coins)
SELECT f.id, r.category_id, r.title, r.description, r.cost_coins
FROM family f CROSS JOIN reward r
WHERE r.family_id IS NULL AND r.archived_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM reward x WHERE x.family_id = f.id)
ORDER BY f.id, r.id;
