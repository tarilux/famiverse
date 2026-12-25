-- 0039 : personnages créés par la famille (décisions de Papa du 25 déc. 2026).
-- Les avatars simples (avatar_key) et les photos (photo_path, photo_crop) ne sont pas modifiés :
-- chacun choisit ce qui s'affiche (show_character = 1 : son personnage ; 0 : sa photo ou son avatar, comme avant).
ALTER TABLE user ADD COLUMN character TEXT CHECK (character IS NULL OR json_valid(character));
ALTER TABLE user ADD COLUMN show_character INTEGER NOT NULL DEFAULT 0 CHECK (show_character IN (0,1));
-- Personnages gardés de côté (les 8 derniers validés).
ALTER TABLE user ADD COLUMN characters_saved TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(characters_saved));

-- Pièces gagnées par un enfant : une pièce gagnée reste gagnée (niveau, badge, saison) ou achetée avec ses pièces.
CREATE TABLE character_item (
  child_id   INTEGER NOT NULL REFERENCES user(id),
  item       TEXT    NOT NULL,                       -- 'hat:chat', 'top:heros'…
  source     TEXT    NOT NULL CHECK (source IN ('level','badge','coins','season')),
  ledger_entry_id INTEGER REFERENCES ledger_entry(id),
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  PRIMARY KEY (child_id, item)
);
