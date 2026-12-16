-- FAMIVERSE — Migration 0001 : schéma initial V1
-- Base : SQLite 3 (mode WAL, foreign_keys=ON activé par l'application à chaque connexion)
-- Conventions :
--   * identifiants INTEGER auto-incrémentés
--   * dates en texte ISO 8601 UTC ('YYYY-MM-DDTHH:MM:SSZ'), dates calendaires 'YYYY-MM-DD'
--   * textes traduisibles en JSON : {"fr": "...", "ar": "..."}
--   * archivage (archived_at) plutôt que suppression

-- =====================================================================
-- FAMILLE, UTILISATEURS, SÉCURITÉ
-- =====================================================================

CREATE TABLE family (
  id            INTEGER PRIMARY KEY,
  name          TEXT    NOT NULL,
  default_locale TEXT   NOT NULL DEFAULT 'fr' CHECK (default_locale IN ('fr','ar')),
  timezone      TEXT    NOT NULL DEFAULT 'Africa/Casablanca',
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

-- Tranches d'âge (référentiel). Le nom affiché vient des fichiers de traduction (clé = code).
CREATE TABLE age_band (
  code     TEXT    PRIMARY KEY,
  min_age  INTEGER NOT NULL,
  max_age  INTEGER NOT NULL,
  sort     INTEGER NOT NULL,
  name     TEXT    NOT NULL CHECK (json_valid(name)),
  CHECK (min_age <= max_age)
);

CREATE TABLE user (
  id                 INTEGER PRIMARY KEY,
  family_id          INTEGER NOT NULL REFERENCES family(id),
  role               TEXT    NOT NULL CHECK (role IN ('parent','child')),
  first_name         TEXT    NOT NULL CHECK (length(trim(first_name)) > 0),
  birth_date         TEXT    CHECK (birth_date IS NULL OR date(birth_date) = birth_date),
  -- Profil de maturité choisi par le parent (sinon calculé depuis la date de naissance)
  age_band_override  TEXT    REFERENCES age_band(code),
  avatar_key         TEXT,                       -- avatar prédéfini
  photo_path         TEXT,                       -- photo importée (chemin relatif dans /data/uploads)
  photo_crop         TEXT    CHECK (photo_crop IS NULL OR json_valid(photo_crop)), -- {x,y,zoom}
  locale             TEXT    NOT NULL DEFAULT 'fr' CHECK (locale IN ('fr','ar')),
  display_prefs      TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(display_prefs)),
  pin_hash           TEXT    NOT NULL,           -- hash scrypt, jamais le code en clair
  pin_failed_count   INTEGER NOT NULL DEFAULT 0,
  pin_locked_until   TEXT,
  pin_changed_at     TEXT,
  status             TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled','archived')),
  archived_at        TEXT,
  created_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  CHECK (role = 'parent' OR birth_date IS NOT NULL),
  CHECK ((status = 'archived') = (archived_at IS NOT NULL))
);
CREATE INDEX idx_user_family ON user(family_id, role, status);

-- Permissions accordées par le parent à un enfant (ex. 'print.request', 'photo.upload')
CREATE TABLE user_permission (
  user_id     INTEGER NOT NULL REFERENCES user(id),
  permission  TEXT    NOT NULL,
  granted     INTEGER NOT NULL CHECK (granted IN (0,1)),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_by  INTEGER REFERENCES user(id),
  PRIMARY KEY (user_id, permission)
);

CREATE TABLE session (
  id            INTEGER PRIMARY KEY,
  token_hash    TEXT    NOT NULL UNIQUE,        -- seul le hash du jeton est stocké
  user_id       INTEGER NOT NULL REFERENCES user(id),
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  last_seen_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  expires_at    TEXT    NOT NULL,
  revoked_at    TEXT,
  user_agent    TEXT,
  ip            TEXT
);
CREATE INDEX idx_session_user ON session(user_id);

CREATE TABLE login_attempt (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER REFERENCES user(id),
  ip         TEXT,
  success    INTEGER NOT NULL CHECK (success IN (0,1)),
  at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX idx_login_attempt_ip ON login_attempt(ip, at);

-- =====================================================================
-- CATÉGORIES, MODÈLES, MISSIONS ET HABITUDES
-- =====================================================================

CREATE TABLE category (
  id          INTEGER PRIMARY KEY,
  family_id   INTEGER REFERENCES family(id),    -- NULL = catégorie de la bibliothèque de base
  scope       TEXT    NOT NULL CHECK (scope IN ('mission','reward','badge','document')),
  code        TEXT,
  name        TEXT    NOT NULL CHECK (json_valid(name)),
  icon        TEXT,
  sort        INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  UNIQUE (family_id, scope, code)
);

-- Modèle de mission (bibliothèque). Modifier un modèle ne change jamais l'historique.
CREATE TABLE mission_template (
  id               INTEGER PRIMARY KEY,
  family_id        INTEGER REFERENCES family(id), -- NULL = bibliothèque de base
  kind             TEXT    NOT NULL DEFAULT 'mission' CHECK (kind IN ('mission','habit')),
  category_id      INTEGER REFERENCES category(id),
  title            TEXT    NOT NULL CHECK (json_valid(title)),
  description      TEXT    CHECK (description IS NULL OR json_valid(description)),
  coins            INTEGER NOT NULL DEFAULT 0 CHECK (coins >= 0),
  xp               INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0),
  suggested_min_age INTEGER,                      -- simple suggestion, ne bloque jamais l'attribution
  suggested_max_age INTEGER,
  tags             TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(tags)), -- ex. ["rangement","educatif","entraide"]
  archived_at      TEXT,
  created_by       INTEGER REFERENCES user(id),
  created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

-- Tâche planifiée : une mission (ponctuelle ou récurrente) ou une habitude, attribuée à un ou plusieurs enfants.
CREATE TABLE task (
  id              INTEGER PRIMARY KEY,
  family_id       INTEGER NOT NULL REFERENCES family(id),
  kind            TEXT    NOT NULL CHECK (kind IN ('mission','habit')),
  template_id     INTEGER REFERENCES mission_template(id),
  category_id     INTEGER REFERENCES category(id),
  title           TEXT    NOT NULL CHECK (json_valid(title)),
  description     TEXT    CHECK (description IS NULL OR json_valid(description)),
  coins           INTEGER NOT NULL DEFAULT 0 CHECK (coins >= 0),
  xp              INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0),
  tags            TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
  -- Récurrence : {"type":"once"} | {"type":"daily"} | {"type":"weekly","days":[1,3,5]}  (1=lundi … 7=dimanche)
  recurrence      TEXT    NOT NULL DEFAULT '{"type":"once"}' CHECK (json_valid(recurrence)),
  start_date      TEXT    NOT NULL CHECK (date(start_date) = start_date),
  end_date        TEXT    CHECK (end_date IS NULL OR date(end_date) = end_date),
  due_time        TEXT    CHECK (due_time IS NULL OR due_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  day_moment      TEXT    CHECK (day_moment IS NULL OR day_moment IN ('morning','noon','afternoon','evening')),
  weekly_target   INTEGER CHECK (weekly_target IS NULL OR weekly_target BETWEEN 1 AND 7),
  status          TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','archived')),
  suspended_until TEXT,
  archived_at     TEXT,
  created_by      INTEGER NOT NULL REFERENCES user(id),
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  CHECK (end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX idx_task_family ON task(family_id, status);

CREATE TABLE task_assignee (
  task_id     INTEGER NOT NULL REFERENCES task(id),
  child_id    INTEGER NOT NULL REFERENCES user(id),
  assigned_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  removed_at  TEXT,
  PRIMARY KEY (task_id, child_id)
);
CREATE INDEX idx_task_assignee_child ON task_assignee(child_id);

-- Exceptions de calendrier pour une tâche : jour sauté, jour de repos, report.
CREATE TABLE task_exception (
  id            INTEGER PRIMARY KEY,
  task_id       INTEGER NOT NULL REFERENCES task(id),
  child_id      INTEGER REFERENCES user(id),     -- NULL = tous les enfants de la tâche
  date          TEXT    NOT NULL CHECK (date(date) = date),
  kind          TEXT    NOT NULL CHECK (kind IN ('skip','rest','postpone')),
  postponed_to  TEXT    CHECK (postponed_to IS NULL OR date(postponed_to) = postponed_to),
  reason        TEXT,
  created_by    INTEGER NOT NULL REFERENCES user(id),
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  CHECK ((kind = 'postpone') = (postponed_to IS NOT NULL))
);

-- Occurrence réelle : une tâche, pour un enfant, à une date. Les valeurs sont figées ici.
CREATE TABLE occurrence (
  id              INTEGER PRIMARY KEY,
  task_id         INTEGER NOT NULL REFERENCES task(id),
  child_id        INTEGER NOT NULL REFERENCES user(id),
  scheduled_date  TEXT    NOT NULL CHECK (date(scheduled_date) = scheduled_date),
  due_at          TEXT,
  title_snapshot  TEXT    NOT NULL CHECK (json_valid(title_snapshot)),
  coins_planned   INTEGER NOT NULL CHECK (coins_planned >= 0),
  xp_planned      INTEGER NOT NULL CHECK (xp_planned >= 0),
  coins_awarded   INTEGER CHECK (coins_awarded IS NULL OR coins_awarded >= 0), -- figé à la validation
  xp_awarded      INTEGER CHECK (xp_awarded IS NULL OR xp_awarded >= 0),
  status          TEXT    NOT NULL DEFAULT 'planned'
                  CHECK (status IN ('planned','submitted','validated','rejected','excused','cancelled','missed')),
  submitted_at    TEXT,
  decided_at      TEXT,
  decided_by      INTEGER REFERENCES user(id),
  decision_note   TEXT,
  reminder_count  INTEGER NOT NULL DEFAULT 0,     -- pour les badges « sans rappel »
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  UNIQUE (task_id, child_id, scheduled_date),
  CHECK ((status = 'validated') = (coins_awarded IS NOT NULL AND xp_awarded IS NOT NULL))
);
CREATE INDEX idx_occurrence_child_date ON occurrence(child_id, scheduled_date);
CREATE INDEX idx_occurrence_status ON occurrence(status);

-- Une occurrence validée est définitive : ses valeurs figées ne changent plus.
CREATE TRIGGER trg_occurrence_validated_frozen
BEFORE UPDATE ON occurrence
WHEN OLD.status = 'validated'
BEGIN
  SELECT RAISE(ABORT, 'occurrence_validated_is_final');
END;

-- Historique des changements de statut d'une occurrence
CREATE TABLE occurrence_event (
  id             INTEGER PRIMARY KEY,
  occurrence_id  INTEGER NOT NULL REFERENCES occurrence(id),
  from_status    TEXT,
  to_status      TEXT    NOT NULL,
  actor_id       INTEGER REFERENCES user(id),   -- NULL = système
  note           TEXT,
  at             TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX idx_occurrence_event_occ ON occurrence_event(occurrence_id);

-- =====================================================================
-- MONNAIES : XP ET PIÈCES (registre en ajout seul)
-- =====================================================================

CREATE TABLE ledger_entry (
  id             INTEGER PRIMARY KEY,
  child_id       INTEGER NOT NULL REFERENCES user(id),
  currency       TEXT    NOT NULL CHECK (currency IN ('xp','coins')),
  direction      TEXT    NOT NULL CHECK (direction IN ('credit','debit')),
  amount         INTEGER NOT NULL CHECK (amount > 0),
  source_type    TEXT    NOT NULL CHECK (source_type IN ('occurrence','adjustment','reward_request','correction','badge')),
  source_id      INTEGER,
  corrects_entry_id INTEGER REFERENCES ledger_entry(id),
  reason         TEXT,
  actor_id       INTEGER REFERENCES user(id),   -- parent ayant effectué l'opération (NULL = système)
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  CHECK (source_type <> 'adjustment' OR (actor_id IS NOT NULL AND reason IS NOT NULL AND length(trim(reason)) > 0)),
  CHECK (source_type <> 'correction' OR corrects_entry_id IS NOT NULL)
);
CREATE INDEX idx_ledger_child ON ledger_entry(child_id, currency, created_at);
-- Une occurrence ne peut rapporter qu'une seule fois chaque monnaie
CREATE UNIQUE INDEX uq_ledger_occurrence ON ledger_entry(source_id, currency)
  WHERE source_type = 'occurrence';

-- Soldes maintenus automatiquement ; jamais négatifs.
CREATE TABLE child_balance (
  child_id      INTEGER PRIMARY KEY REFERENCES user(id),
  xp_total      INTEGER NOT NULL DEFAULT 0 CHECK (xp_total >= 0),
  coins_balance INTEGER NOT NULL DEFAULT 0 CHECK (coins_balance >= 0),
  coins_earned_total INTEGER NOT NULL DEFAULT 0 CHECK (coins_earned_total >= 0),
  updated_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TRIGGER trg_user_child_balance
AFTER INSERT ON user WHEN NEW.role = 'child'
BEGIN
  INSERT INTO child_balance(child_id) VALUES (NEW.id);
END;

CREATE TRIGGER trg_ledger_apply
AFTER INSERT ON ledger_entry
BEGIN
  UPDATE child_balance SET
    xp_total = xp_total + CASE WHEN NEW.currency = 'xp'
                 THEN (CASE NEW.direction WHEN 'credit' THEN NEW.amount ELSE -NEW.amount END) ELSE 0 END,
    coins_balance = coins_balance + CASE WHEN NEW.currency = 'coins'
                 THEN (CASE NEW.direction WHEN 'credit' THEN NEW.amount ELSE -NEW.amount END) ELSE 0 END,
    coins_earned_total = coins_earned_total + CASE WHEN NEW.currency = 'coins' AND NEW.direction = 'credit'
                 AND NEW.source_type IN ('occurrence','adjustment','badge') THEN NEW.amount ELSE 0 END,
    updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')
  WHERE child_id = NEW.child_id;
  SELECT RAISE(ABORT, 'ledger_child_without_balance') WHERE changes() = 0;
END;

-- Le registre ne se modifie ni ne s'efface jamais (on ajoute un mouvement correctif).
CREATE TRIGGER trg_ledger_no_update BEFORE UPDATE ON ledger_entry
BEGIN SELECT RAISE(ABORT, 'ledger_is_append_only'); END;
CREATE TRIGGER trg_ledger_no_delete BEFORE DELETE ON ledger_entry
BEGIN SELECT RAISE(ABORT, 'ledger_is_append_only'); END;

-- =====================================================================
-- NIVEAUX ET BADGES
-- =====================================================================

CREATE TABLE level (
  number        INTEGER PRIMARY KEY CHECK (number >= 1),
  name          TEXT    NOT NULL CHECK (json_valid(name)),
  xp_threshold  INTEGER NOT NULL UNIQUE CHECK (xp_threshold >= 0)
);

CREATE TABLE badge (
  id            INTEGER PRIMARY KEY,
  family_id     INTEGER REFERENCES family(id),  -- NULL = collection de base
  code          TEXT    NOT NULL,
  category      TEXT    NOT NULL CHECK (category IN ('regularity','missions','autonomy','family','savings','special')),
  name          TEXT    NOT NULL CHECK (json_valid(name)),
  description   TEXT    NOT NULL CHECK (json_valid(description)),
  illustration  TEXT,
  -- Règle de déblocage automatique, ou NULL si attribution manuelle uniquement.
  -- ex. {"type":"validated_count","min":10}  {"type":"streak_days","min":7}
  rule          TEXT    CHECK (rule IS NULL OR json_valid(rule)),
  manual_allowed INTEGER NOT NULL DEFAULT 0 CHECK (manual_allowed IN (0,1)),
  active        INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  sort          INTEGER NOT NULL DEFAULT 0,
  UNIQUE (family_id, code)
);

CREATE TABLE child_badge (
  id           INTEGER PRIMARY KEY,
  child_id     INTEGER NOT NULL REFERENCES user(id),
  badge_id     INTEGER NOT NULL REFERENCES badge(id),
  awarded_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  awarded_by   INTEGER REFERENCES user(id),     -- NULL = déblocage automatique
  context_year INTEGER,                          -- badges annuels (anniversaire, fin d'année)
  reason       TEXT
);
CREATE UNIQUE INDEX uq_child_badge ON child_badge(child_id, badge_id, IFNULL(context_year, 0));

-- =====================================================================
-- RÉCOMPENSES
-- =====================================================================

CREATE TABLE reward (
  id           INTEGER PRIMARY KEY,
  family_id    INTEGER REFERENCES family(id),   -- NULL = catalogue de base
  category_id  INTEGER REFERENCES category(id),
  title        TEXT    NOT NULL CHECK (json_valid(title)),
  description  TEXT    CHECK (description IS NULL OR json_valid(description)),
  cost_coins   INTEGER NOT NULL CHECK (cost_coins > 0),
  image_path   TEXT,
  active       INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  archived_at  TEXT,
  created_by   INTEGER REFERENCES user(id),
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE reward_request (
  id             INTEGER PRIMARY KEY,
  reward_id      INTEGER NOT NULL REFERENCES reward(id),
  child_id       INTEGER NOT NULL REFERENCES user(id),
  title_snapshot TEXT    NOT NULL CHECK (json_valid(title_snapshot)),
  cost_snapshot  INTEGER NOT NULL CHECK (cost_snapshot > 0),
  status         TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','refused','cancelled')),
  requested_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  decided_at     TEXT,
  decided_by     INTEGER REFERENCES user(id),
  decision_note  TEXT,
  ledger_entry_id INTEGER REFERENCES ledger_entry(id),
  CHECK ((status = 'accepted') = (ledger_entry_id IS NOT NULL))
);
CREATE INDEX idx_reward_request_child ON reward_request(child_id, status);

CREATE TRIGGER trg_reward_request_final
BEFORE UPDATE ON reward_request
WHEN OLD.status IN ('accepted','refused','cancelled')
BEGIN SELECT RAISE(ABORT, 'reward_request_is_final'); END;

-- =====================================================================
-- NOTIFICATIONS ET MESSAGES
-- =====================================================================

CREATE TABLE notification (
  id            INTEGER PRIMARY KEY,
  recipient_id  INTEGER NOT NULL REFERENCES user(id),
  type          TEXT    NOT NULL CHECK (type IN (
                  'mission_assigned','mission_submitted','mission_validated','mission_rejected',
                  'reward_requested','reward_accepted','reward_refused',
                  'message_new','family_event','badge_unlocked','level_up','system')),
  payload       TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(payload)), -- texte rendu via traductions
  group_key     TEXT,                            -- regroupement à l'affichage
  read_at       TEXT,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX idx_notification_recipient ON notification(recipient_id, read_at, created_at);

CREATE TABLE message (
  id           INTEGER PRIMARY KEY,
  family_id    INTEGER NOT NULL REFERENCES family(id),
  author_id    INTEGER NOT NULL REFERENCES user(id),
  content      TEXT    NOT NULL CHECK (length(trim(content)) > 0),
  to_all_children INTEGER NOT NULL DEFAULT 0 CHECK (to_all_children IN (0,1)),
  expires_at   TEXT,
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE message_recipient (
  message_id   INTEGER NOT NULL REFERENCES message(id),
  recipient_id INTEGER NOT NULL REFERENCES user(id),
  read_at      TEXT,
  PRIMARY KEY (message_id, recipient_id)
);
CREATE INDEX idx_message_recipient ON message_recipient(recipient_id, read_at);

-- =====================================================================
-- CALENDRIER (vacances scolaires, jours fériés) — saisis par le parent, jamais inventés
-- =====================================================================

CREATE TABLE calendar_off_period (
  id          INTEGER PRIMARY KEY,
  family_id   INTEGER NOT NULL REFERENCES family(id),
  kind        TEXT    NOT NULL CHECK (kind IN ('school_holiday','public_holiday','family_off')),
  label       TEXT    NOT NULL CHECK (json_valid(label)),
  start_date  TEXT    NOT NULL CHECK (date(start_date) = start_date),
  end_date    TEXT    NOT NULL CHECK (date(end_date) = end_date),
  source      TEXT,                              -- d'où vient la date (vérification)
  created_by  INTEGER REFERENCES user(id),
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  CHECK (end_date >= start_date)
);
CREATE INDEX idx_calendar_off ON calendar_off_period(family_id, start_date, end_date);

-- =====================================================================
-- IMPRESSION
-- =====================================================================

CREATE TABLE print_job (
  id            INTEGER PRIMARY KEY,
  family_id     INTEGER NOT NULL REFERENCES family(id),
  kind          TEXT    NOT NULL CHECK (kind IN ('mission_ticket','progress_ticket','document','certificate','image')),
  child_id      INTEGER REFERENCES user(id),
  payload       TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(payload)),
  rendered_path TEXT,                            -- image 576 px rendue côté serveur (aperçu = papier)
  status        TEXT    NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','printing','done','failed','cancelled')),
  origin        TEXT    NOT NULL CHECK (origin IN ('manual','auto','reprint')),
  reprint_of    INTEGER REFERENCES print_job(id),
  requested_by  INTEGER REFERENCES user(id),
  error         TEXT,
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  finished_at   TEXT
);
CREATE INDEX idx_print_job_status ON print_job(status, created_at);

-- =====================================================================
-- DOCUMENTS, LISTES, CERTIFICATS (modèles simples V1)
-- =====================================================================

CREATE TABLE document (
  id           INTEGER PRIMARY KEY,
  family_id    INTEGER REFERENCES family(id),   -- NULL = modèle de base
  kind         TEXT    NOT NULL CHECK (kind IN ('list','document','certificate','printable')),
  is_template  INTEGER NOT NULL DEFAULT 0 CHECK (is_template IN (0,1)),
  title        TEXT    NOT NULL CHECK (json_valid(title)),
  -- liste : {"items":[{"text":"…","done":false}]} ; document : {"blocks":[…]} ; certificat : champs à remplir
  content      TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(content)),
  file_path    TEXT,                             -- supports imprimables (images)
  child_id     INTEGER REFERENCES user(id),
  archived_at  TEXT,
  created_by   INTEGER REFERENCES user(id),
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

-- =====================================================================
-- TÂCHES AUTOMATIQUES (fixes en V1 : impression auto, sauvegardes, génération des occurrences)
-- =====================================================================

CREATE TABLE scheduled_job (
  code         TEXT    PRIMARY KEY CHECK (code IN ('auto_print','backup','occurrence_generation','badge_check')),
  enabled      INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
  -- ex. {"time":"16:15","weekdays":[1,2,3,4,5],"skip_school_holidays":true,"skip_public_holidays":true}
  config       TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(config)),
  last_run_at  TEXT,
  updated_by   INTEGER REFERENCES user(id),
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE job_run (
  id          INTEGER PRIMARY KEY,
  job_code    TEXT    NOT NULL REFERENCES scheduled_job(code),
  started_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  finished_at TEXT,
  outcome     TEXT    CHECK (outcome IN ('success','skipped','failed')),
  details     TEXT    CHECK (details IS NULL OR json_valid(details))
);
CREATE INDEX idx_job_run ON job_run(job_code, started_at);

-- =====================================================================
-- SAUVEGARDES
-- =====================================================================

CREATE TABLE backup (
  id            INTEGER PRIMARY KEY,
  kind          TEXT    NOT NULL CHECK (kind IN ('auto','manual','pre_restore')),
  file_name     TEXT    NOT NULL UNIQUE,
  size_bytes    INTEGER,
  sha256        TEXT,
  status        TEXT    NOT NULL CHECK (status IN ('running','ok','failed')),
  verified_at   TEXT,                            -- vérification : archive relue + base ouverte + contrôle d'intégrité
  verify_result TEXT,
  copied_to     TEXT,                            -- destination externe éventuelle
  created_by    INTEGER REFERENCES user(id),
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  error         TEXT
);

-- =====================================================================
-- RÉGLAGES ET JOURNAL D'ACTIVITÉ
-- =====================================================================

CREATE TABLE setting (
  family_id   INTEGER NOT NULL REFERENCES family(id),
  key         TEXT    NOT NULL,
  value       TEXT    NOT NULL CHECK (json_valid(value)),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  PRIMARY KEY (family_id, key)
);

CREATE TABLE audit_log (
  id           INTEGER PRIMARY KEY,
  family_id    INTEGER REFERENCES family(id),
  actor_id     INTEGER REFERENCES user(id),     -- NULL = système / automatisation
  action       TEXT    NOT NULL,                 -- ex. 'task.create', 'occurrence.validate', 'print.auto'
  entity_type  TEXT,
  entity_id    INTEGER,
  data         TEXT    CHECK (data IS NULL OR json_valid(data)),
  at           TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX idx_audit_entity ON audit_log(entity_type, entity_id);
CREATE INDEX idx_audit_at ON audit_log(at);

CREATE TRIGGER trg_audit_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log_is_append_only'); END;
CREATE TRIGGER trg_audit_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit_log_is_append_only'); END;

-- Un utilisateur n'est jamais supprimé physiquement (archivage uniquement).
CREATE TRIGGER trg_user_no_delete BEFORE DELETE ON user
BEGIN SELECT RAISE(ABORT, 'user_archive_instead_of_delete'); END;
