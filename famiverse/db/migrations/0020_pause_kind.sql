-- 0020 : type de pause (décision de Papa du 10 déc. 2026) : vacances, maladie, voyage, autre.
-- Sert à FAMIVERSE TV (« Bonnes vacances ! » seulement pour des vacances). Les pauses déjà créées deviennent « autre ».
ALTER TABLE pause ADD COLUMN kind TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('vacation','illness','travel','other'));
