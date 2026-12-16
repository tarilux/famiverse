-- V1.1 — Pénalités progressives (cahier des charges section 18 ; décisions de Papa du 5 déc. 2026).
-- Une mission ou habitude pas faite 48 h après son heure limite (ou la fin de sa journée) devient un « oubli ».
-- Oublis comptés par mois : 1er = rappel ; 2e = avertissement ; 3e = petite pénalité en pièces (selon l'âge) ;
-- 4e et suivants = intervention parentale (le parent décide du montant). Jamais d'XP retiré ; solde jamais négatif.

-- Montant de la petite pénalité (3e oubli du mois) selon la tranche d'âge.
CREATE TABLE penalty_amount (
  age_band  TEXT    PRIMARY KEY REFERENCES age_band(code),
  coins     INTEGER NOT NULL CHECK (coins >= 0)
);
INSERT INTO penalty_amount(age_band, coins) VALUES
  ('little_explorer', 2), ('young_adventurer', 4), ('confirmed_explorer', 6), ('great_strategist', 10), ('young_adult', 10);

-- Réglages : les pénalités ne comptent que les missions dont l'heure limite est postérieure à leur mise en service
-- (pas de rattrapage sur le passé).
CREATE TABLE penalty_config (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  active_since  TEXT    NOT NULL
);
INSERT INTO penalty_config(id, active_since) VALUES (1, strftime('%Y-%m-%dT%H:%M:%SZ','now'));

-- Un oubli (une mission « manquée ») et l'étape de pénalité appliquée.
CREATE TABLE penalty (
  id              INTEGER PRIMARY KEY,
  occurrence_id   INTEGER NOT NULL UNIQUE REFERENCES occurrence(id),
  child_id        INTEGER NOT NULL REFERENCES user(id),
  month           TEXT    NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  rank            INTEGER NOT NULL CHECK (rank >= 1),                 -- n-ième oubli du mois
  step            TEXT    NOT NULL CHECK (step IN ('reminder','warning','coins','parent')),
  coins_planned   INTEGER NOT NULL DEFAULT 0 CHECK (coins_planned >= 0),
  coins_taken     INTEGER NOT NULL DEFAULT 0 CHECK (coins_taken >= 0),
  ledger_entry_id INTEGER REFERENCES ledger_entry(id),
  -- done : appliquée ; pending_parent : un parent doit décider ; cancelled : oubli excusé ensuite par un parent
  status          TEXT    NOT NULL DEFAULT 'done' CHECK (status IN ('done','pending_parent','cancelled')),
  decided_by      INTEGER REFERENCES user(id),
  decided_at      TEXT,
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX idx_penalty_child_month ON penalty(child_id, month);

-- Nouveau type de notification « mission_missed » (la table est reconstruite, comme dans 0010).
CREATE TABLE notification_new (
  id            INTEGER PRIMARY KEY,
  recipient_id  INTEGER NOT NULL REFERENCES user(id),
  type          TEXT    NOT NULL CHECK (type IN (
                  'mission_assigned','mission_submitted','mission_validated','mission_rejected',
                  'reward_requested','reward_accepted','reward_refused',
                  'message_new','family_event','badge_unlocked','level_up','system',
                  'delegation_proposed','delegation_accepted','delegation_refused','delegation_cancelled',
                  'mission_missed')),
  payload       TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(payload)),
  group_key     TEXT,
  read_at       TEXT,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
INSERT INTO notification_new(id, recipient_id, type, payload, group_key, read_at, created_at)
  SELECT id, recipient_id, type, payload, group_key, read_at, created_at FROM notification;
DROP TABLE notification;
ALTER TABLE notification_new RENAME TO notification;
CREATE INDEX idx_notification_recipient ON notification(recipient_id, read_at, created_at);
