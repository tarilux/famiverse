-- Connexion faite depuis la tablette de la maison : sert aux heures d'accès des enfants (décision de Papa du 15 déc. 2026).
-- Vide pour les téléphones et les ordinateurs, qui ne sont pas limités.
ALTER TABLE session ADD COLUMN device_id INTEGER REFERENCES tv_device(id);
