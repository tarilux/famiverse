-- Prénom écrit en arabe (facultatif) : affiché à la place du prénom latin quand l'écran est en arabe.
ALTER TABLE user ADD COLUMN first_name_ar TEXT CHECK (first_name_ar IS NULL OR (length(trim(first_name_ar)) > 0 AND length(first_name_ar) <= 40));
