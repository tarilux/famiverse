-- V1.1 — Délégation de missions entre enfants (décisions de Papa du 5 déc. 2026).
-- Un enfant propose de confier une de ses missions (ou habitudes) à un frère ou une sœur, qui accepte ou refuse.
-- Pas d'accord préalable obligatoire du parent ; un parent peut annuler à tout moment avant la fin. Pas de limite.
-- Celui qui délègue ne perd rien. Celui qui reçoit : XP normaux + pièces doublées (0 pièce → autant de pièces que d'XP).

CREATE TABLE occurrence_delegation (
  id                INTEGER PRIMARY KEY,
  occurrence_id     INTEGER NOT NULL REFERENCES occurrence(id),   -- mission d'origine (celle de l'enfant qui délègue)
  from_child_id     INTEGER NOT NULL REFERENCES user(id),
  to_child_id       INTEGER NOT NULL REFERENCES user(id),
  status            TEXT    NOT NULL DEFAULT 'proposed'
                    CHECK (status IN ('proposed','accepted','refused','withdrawn','cancelled')),
  new_occurrence_id INTEGER REFERENCES occurrence(id),            -- mission créée pour celui qui reçoit (après acceptation)
  decided_at        TEXT,
  decided_by        INTEGER REFERENCES user(id),
  created_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  CHECK (from_child_id <> to_child_id),
  CHECK (status <> 'accepted' OR new_occurrence_id IS NOT NULL)
);
-- Une seule délégation en cours (proposée ou acceptée) par mission.
CREATE UNIQUE INDEX uq_delegation_active ON occurrence_delegation(occurrence_id) WHERE status IN ('proposed','accepted');
CREATE INDEX idx_delegation_to ON occurrence_delegation(to_child_id, status);

-- Mission reçue par délégation : ses pièces prévues sont déjà doublées (plafond ×2, XP jamais doublés).
ALTER TABLE occurrence ADD COLUMN delegation_id INTEGER REFERENCES occurrence_delegation(id);

-- Nouveaux types de notification (la liste autorisée est dans une contrainte : la table est reconstruite).
CREATE TABLE notification_new (
  id            INTEGER PRIMARY KEY,
  recipient_id  INTEGER NOT NULL REFERENCES user(id),
  type          TEXT    NOT NULL CHECK (type IN (
                  'mission_assigned','mission_submitted','mission_validated','mission_rejected',
                  'reward_requested','reward_accepted','reward_refused',
                  'message_new','family_event','badge_unlocked','level_up','system',
                  'delegation_proposed','delegation_accepted','delegation_refused','delegation_cancelled')),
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
