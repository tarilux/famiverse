-- Rendez-vous sur plusieurs jours (décision de Papa du 11 déc. 2026) : un rendez-vous « une fois » peut avoir une date de fin
-- (colonie, voyage scolaire). Il apparaît chaque jour de la période ; l'heure de début vaut pour le premier jour ; pas d'heure de fin.
ALTER TABLE agenda_event ADD COLUMN end_date TEXT
  CHECK (end_date IS NULL OR (date(end_date) = end_date AND end_date > start_date AND repeat = 'none' AND end_time IS NULL));
