-- 0005 : les tâches créées depuis la bibliothèque reprennent les étiquettes du modèle
-- (rangement, éducatif, entraide…), utilisées par les badges. Rien d'autre n'est modifié.
UPDATE task SET tags = (SELECT m.tags FROM mission_template m WHERE m.id = task.template_id)
WHERE template_id IS NOT NULL AND tags = '[]';
