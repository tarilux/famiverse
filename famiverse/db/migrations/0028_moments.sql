-- 0028 — Les 4 moments de la journée (décision de Papa, 17 déc. 2026) :
-- Matin, Après l'école, Soir, Avant de se coucher. « Midi » et « Après-midi » deviennent « Après l'école ».
-- SQLite ne permet pas de changer la contrainte de day_moment sans reconstruire la table task :
-- on ajoute une nouvelle colonne « moment » et on vide l'ancienne (gardée, plus utilisée).
ALTER TABLE task ADD COLUMN moment TEXT CHECK (moment IS NULL OR moment IN ('morning','after_school','evening','bedtime'));
UPDATE task SET moment = CASE day_moment
  WHEN 'morning' THEN 'morning' WHEN 'noon' THEN 'after_school' WHEN 'afternoon' THEN 'after_school' WHEN 'evening' THEN 'evening' END
  WHERE day_moment IS NOT NULL;
UPDATE task SET day_moment = NULL;
