-- 0029 : « l'oubli compte » (décision de Papa du 17 déc. 2026). Pour chaque mission ou habitude, le parent choisit
-- si un oubli est compté. Non coché : jamais d'oubli ni de pénalité, et la tâche n'entre pas dans la règle de la moitié ;
-- pas faite à la fin du délai de grâce, elle passe « Pas faite » (statut 'excused', note 'not_counted').
-- Par défaut : coché (décision de Papa : « toujours oui »). Toutes les tâches existantes restent comptées.
ALTER TABLE task ADD COLUMN counts_missed INTEGER NOT NULL DEFAULT 1 CHECK (counts_missed IN (0,1));
