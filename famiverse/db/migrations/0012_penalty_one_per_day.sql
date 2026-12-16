-- Décision de Papa du 8 déc. 2026 : au plus UN oubli par enfant et par jour, quel que soit le nombre de missions oubliées.
-- Avant, une seule mauvaise journée déclenchait d'un coup rappel, avertissement et pénalité.
-- Les oublis déjà enregistrés sont recomptés avec cette règle et les pièces retirées sont rendues.

ALTER TABLE penalty ADD COLUMN date TEXT;
UPDATE penalty SET date = (SELECT o.scheduled_date FROM occurrence o WHERE o.id = penalty.occurrence_id);

-- Trace dans le journal, puis pièces rendues (mouvement de correction : l'original reste visible dans l'historique).
INSERT INTO audit_log(family_id, actor_id, action, entity_type, entity_id, data)
  SELECT u.family_id, NULL, 'penalty.recount', 'user', p.child_id, json_object('coins', SUM(p.coins_taken))
  FROM penalty p JOIN user u ON u.id = p.child_id
  WHERE p.status <> 'cancelled' AND p.coins_taken > 0 AND p.ledger_entry_id IS NOT NULL
  GROUP BY p.child_id;
INSERT INTO ledger_entry(child_id, currency, direction, amount, source_type, corrects_entry_id, reason, actor_id)
  SELECT child_id, 'coins', 'credit', coins_taken, 'correction', ledger_entry_id, 'penalty_recount', NULL
  FROM penalty WHERE status <> 'cancelled' AND coins_taken > 0 AND ledger_entry_id IS NOT NULL;

-- Une seule ligne par enfant et par jour (de préférence une ligne non excusée, puis la plus ancienne).
DELETE FROM penalty WHERE EXISTS (
  SELECT 1 FROM penalty k WHERE k.child_id = penalty.child_id AND k.date = penalty.date AND k.id <> penalty.id
    AND ((k.status = 'cancelled') < (penalty.status = 'cancelled')
      OR ((k.status = 'cancelled') = (penalty.status = 'cancelled') AND k.id < penalty.id)));
CREATE UNIQUE INDEX uq_penalty_child_day ON penalty(child_id, date);

-- Nouveau rang dans le mois, sans jamais reprendre de pièces pour le passé.
UPDATE penalty SET rank = (SELECT COUNT(*) FROM penalty k
    WHERE k.child_id = penalty.child_id AND k.month = penalty.month AND k.status <> 'cancelled' AND k.date <= penalty.date)
  WHERE status <> 'cancelled';
UPDATE penalty SET step = CASE rank WHEN 1 THEN 'reminder' WHEN 2 THEN 'warning' WHEN 3 THEN 'coins' ELSE 'parent' END,
    coins_planned = 0, coins_taken = 0, ledger_entry_id = NULL, status = 'done'
  WHERE status <> 'cancelled';
