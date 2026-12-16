-- Décision du 4 déc. 2026 : FAMIVERSE n'a pas de rappels en V1, donc le badge « Sans rappel »
-- ne peut pas être mesuré. Il devient un badge attribué à la main par un parent.
UPDATE badge SET rule = NULL, manual_allowed = 1 WHERE code = 'no_reminder_10' AND family_id IS NULL;
