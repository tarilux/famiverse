-- FAMIVERSE TV arrêtée par Papa le 20 déc. 2026 (« jusqu'à nouvel ordre ») : seule la tablette reste.
-- Les télés encore reliées sont déliées (une tablette garde son accès).
UPDATE tv_device SET revoked_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE revoked_at IS NULL
  AND COALESCE(app_kind, (SELECT p.kind FROM tv_pair_request p WHERE p.device_id = tv_device.id), 'tv') = 'tv';
