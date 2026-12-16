-- Décision du 4 déc. 2026 : validation automatique, au choix du parent, habitude par habitude.
-- 1 = l'habitude est validée (pièces et XP crédités) dès que l'enfant la signale ; 0 (par défaut) = un parent valide.
-- Réservé aux habitudes (contrôlé par le serveur).
ALTER TABLE task ADD COLUMN auto_validate INTEGER NOT NULL DEFAULT 0 CHECK (auto_validate IN (0,1));
