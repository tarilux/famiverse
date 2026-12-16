-- Éditeur avancé de documents (V1.1, décisions de Papa du 9 déc. 2026) :
-- documents faits de blocs à empiler (titre, texte, cases, liste à puces, citation, ligne, séparateur, espace, image),
-- imprimés sur l'imprimante à tickets ; images envoyées du téléphone ; les enfants de 9 ans et plus créent leurs propres documents.
-- Le contenu d'un document « document » devient {"blocks":[…]} ; l'ancien format {"text":"…"} reste lisible.

CREATE TABLE document_image (
  id          INTEGER PRIMARY KEY,
  family_id   INTEGER NOT NULL REFERENCES family(id),
  path        TEXT    NOT NULL UNIQUE,              -- relatif à uploads/ (docimages/…)
  width       INTEGER NOT NULL CHECK (width > 0),
  height      INTEGER NOT NULL CHECK (height > 0),
  uploaded_by INTEGER NOT NULL REFERENCES user(id),
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX idx_document_image_family ON document_image(family_id);
