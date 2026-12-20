-- Un enfant invité effacé restait rattaché aux missions et habitudes de la famille (caché dans le formulaire) :
-- l'enregistrement d'une mission était alors refusé (« Choisissez au moins un enfant valide »). On le détache.
UPDATE task_assignee SET removed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
WHERE removed_at IS NULL
  AND child_id IN (SELECT u.id FROM user u JOIN guest_stay s ON s.id = u.guest_stay_id WHERE s.purged_at IS NOT NULL);
