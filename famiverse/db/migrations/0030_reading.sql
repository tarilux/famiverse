-- 0030 : espace Lecture (décisions de Papa du 17 déc. 2026).
-- Les parents ajoutent les livres (titre, nombre de chapitres, photo de couverture facultative) et choisissent
-- les pièces et l'XP gagnés par chapitre. L'enfant signale les chapitres dans l'ordre ; un parent valide chaque chapitre.
-- Chaque chapitre signalé est une occurrence ordinaire : elle passe par « À valider » et par le registre comme une mission.
CREATE TABLE book (
  id          INTEGER PRIMARY KEY,
  family_id   INTEGER NOT NULL REFERENCES family(id),
  title       TEXT    NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
  chapters    INTEGER NOT NULL CHECK (chapters BETWEEN 1 AND 300),
  coins       INTEGER NOT NULL DEFAULT 2 CHECK (coins BETWEEN 0 AND 10000),
  xp          INTEGER NOT NULL DEFAULT 10 CHECK (xp BETWEEN 0 AND 10000),
  cover_path  TEXT,
  archived_at TEXT,
  created_by  INTEGER REFERENCES user(id),
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX idx_book_family ON book(family_id);

-- Enfants qui lisent ce livre (chacun a sa propre progression).
CREATE TABLE book_child (
  book_id  INTEGER NOT NULL REFERENCES book(id),
  child_id INTEGER NOT NULL REFERENCES user(id),
  PRIMARY KEY (book_id, child_id)
);

-- Une tâche support (archivée, facultative, oubli non compté) par chapitre : elle porte le titre et les récompenses
-- de l'occurrence. Elle n'apparaît jamais dans la liste des missions et ne crée aucune occurrence toute seule.
CREATE TABLE book_chapter_task (
  book_id INTEGER NOT NULL REFERENCES book(id),
  chapter INTEGER NOT NULL,
  task_id INTEGER NOT NULL REFERENCES task(id),
  PRIMARY KEY (book_id, chapter)
);

ALTER TABLE occurrence ADD COLUMN book_id INTEGER REFERENCES book(id);
ALTER TABLE occurrence ADD COLUMN chapter INTEGER;
CREATE INDEX idx_occurrence_book ON occurrence(book_id, child_id, chapter) WHERE book_id IS NOT NULL;
