-- Badge « Esprit d'équipe » automatique (décision de Papa du 10 déc. 2026) : 10 objectifs collectifs réussis
-- (cagnotte atteinte ou récompense donnée) auxquels l'enfant a versé des pièces. Il peut toujours être donné à la main.
UPDATE badge SET rule = '{"type":"collective_goals","min":10}',
  description = '{"fr":"10 objectifs collectifs réussis","ar":"10 أهداف جماعية محققة"}'
WHERE code = 'collective_10' AND family_id IS NULL;
