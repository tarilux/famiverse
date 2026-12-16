-- Récompenses collectives (V1.1, décisions de Papa du 8 déc. 2026) : une cagnotte commune à plusieurs enfants.
-- Chacun verse librement des pièces de son solde ; date limite facultative ; un parent confirme quand la récompense est donnée.
-- Objectif annulé ou date dépassée : chacun récupère ce qu'il a versé.

CREATE TABLE reward_goal (
  id           INTEGER PRIMARY KEY,
  family_id    INTEGER NOT NULL REFERENCES family(id),
  title        TEXT    NOT NULL CHECK (json_valid(title)),
  target_coins INTEGER NOT NULL CHECK (target_coins > 0),
  deadline     TEXT    CHECK (deadline IS NULL OR date(deadline) = deadline),   -- dernier jour pour verser (compris)
  status       TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open','reached','given','cancelled','expired')),
  created_by   INTEGER NOT NULL REFERENCES user(id),
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  reached_at   TEXT,
  closed_at    TEXT,
  closed_by    INTEGER REFERENCES user(id),     -- NULL = date limite dépassée
  CHECK ((status IN ('given','cancelled','expired')) = (closed_at IS NOT NULL))
);
CREATE INDEX idx_reward_goal_family ON reward_goal(family_id, status);

CREATE TABLE reward_goal_child (
  goal_id  INTEGER NOT NULL REFERENCES reward_goal(id),
  child_id INTEGER NOT NULL REFERENCES user(id),
  PRIMARY KEY (goal_id, child_id)
);

-- Un versement = un débit dans le registre ; un remboursement = un mouvement correctif (rien n'est effacé).
CREATE TABLE reward_goal_contribution (
  id              INTEGER PRIMARY KEY,
  goal_id         INTEGER NOT NULL REFERENCES reward_goal(id),
  child_id        INTEGER NOT NULL REFERENCES user(id),
  coins           INTEGER NOT NULL CHECK (coins > 0),
  ledger_entry_id INTEGER NOT NULL UNIQUE REFERENCES ledger_entry(id),
  refund_entry_id INTEGER UNIQUE REFERENCES ledger_entry(id),
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX idx_goal_contribution ON reward_goal_contribution(goal_id, child_id);

CREATE TRIGGER trg_reward_goal_final
BEFORE UPDATE ON reward_goal
WHEN OLD.status IN ('given','cancelled','expired')
BEGIN SELECT RAISE(ABORT, 'reward_goal_is_final'); END;
