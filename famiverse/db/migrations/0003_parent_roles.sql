-- FAMIVERSE — Migration 0003 : niveaux d'administration des parents
-- ✅ Décision (3 déc. 2026) : Papa = super administrateur, Maman = administratrice.
--   super_admin : tout, y compris la gestion des comptes parents.
--   admin       : gestion familiale complète, sans gérer les comptes parents.

ALTER TABLE user ADD COLUMN admin_level TEXT
  CHECK (admin_level IS NULL OR admin_level IN ('super_admin','admin'));

-- Parents existants : le premier parent de chaque famille devient super administrateur, les autres administrateurs.
UPDATE user SET admin_level = CASE
  WHEN id = (SELECT min(u2.id) FROM user u2 WHERE u2.family_id = user.family_id AND u2.role = 'parent') THEN 'super_admin'
  ELSE 'admin' END
WHERE role = 'parent';

-- Un parent a toujours un niveau ; un enfant n'en a jamais.
CREATE TRIGGER trg_user_admin_level_insert BEFORE INSERT ON user
WHEN (NEW.role = 'parent' AND NEW.admin_level IS NULL) OR (NEW.role = 'child' AND NEW.admin_level IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'user_admin_level_invalid'); END;

CREATE TRIGGER trg_user_admin_level_update BEFORE UPDATE OF role, admin_level ON user
WHEN (NEW.role = 'parent' AND NEW.admin_level IS NULL) OR (NEW.role = 'child' AND NEW.admin_level IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'user_admin_level_invalid'); END;

-- Il reste toujours au moins un super administrateur actif dans la famille.
CREATE TRIGGER trg_keep_one_super_admin BEFORE UPDATE OF admin_level, status ON user
WHEN OLD.admin_level = 'super_admin' AND OLD.status = 'active'
  AND (NEW.admin_level IS NOT 'super_admin' OR NEW.status <> 'active')
  AND (SELECT count(*) FROM user u WHERE u.family_id = OLD.family_id AND u.admin_level = 'super_admin' AND u.status = 'active' AND u.id <> OLD.id) = 0
BEGIN SELECT RAISE(ABORT, 'last_super_admin'); END;
