-- Version de l'appli installée sur chaque écran (envoyée par l'appli à chaque lecture), pour la page 📺 Télé
-- (décision de Papa du 11 déc. 2026 : montrer « à jour » ou « mise à jour en attente »).
ALTER TABLE tv_device ADD COLUMN app_kind TEXT CHECK (app_kind IS NULL OR app_kind IN ('tv','tablet'));
ALTER TABLE tv_device ADD COLUMN app_version_code INTEGER;
ALTER TABLE tv_device ADD COLUMN app_version_name TEXT CHECK (app_version_name IS NULL OR length(app_version_name) <= 20);
