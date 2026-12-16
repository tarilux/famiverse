-- 0021 : agenda partagé de la famille (décisions de Papa du 10 déc. 2026, voir updates.md § 1).
-- Rendez-vous d'une ou plusieurs personnes, répétés ou non, avec rappels (notification « Événement familial »),
-- compte à rebours et case « Parents seulement ». Jamais effacé : un rendez-vous retiré garde deleted_at (historique).
CREATE TABLE agenda_event (
  id           INTEGER PRIMARY KEY,
  family_id    INTEGER NOT NULL REFERENCES family(id),
  title        TEXT    NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 80),
  category     TEXT    NOT NULL DEFAULT 'other' CHECK (category IN ('health','school','sport','outing','other')),
  place        TEXT    CHECK (place IS NULL OR length(place) <= 80),
  note         TEXT    CHECK (note IS NULL OR length(note) <= 300),
  start_date   TEXT    NOT NULL CHECK (date(start_date) = start_date),
  -- Heures locales de la famille (HH:MM) ; sans heure = toute la journée.
  start_time   TEXT    CHECK (start_time IS NULL OR (length(start_time) = 5 AND time(start_time || ':00') = start_time || ':00')),
  end_time     TEXT    CHECK (end_time IS NULL OR (length(end_time) = 5 AND time(end_time || ':00') = end_time || ':00')),
  repeat       TEXT    NOT NULL DEFAULT 'none' CHECK (repeat IN ('none','weekly','monthly')),
  weekdays     TEXT    CHECK (weekdays IS NULL OR json_valid(weekdays)),   -- chaque semaine : [1..7], 1 = lundi
  until_date   TEXT    CHECK (until_date IS NULL OR date(until_date) = until_date),
  remind_eve   INTEGER NOT NULL DEFAULT 1 CHECK (remind_eve IN (0,1)),     -- la veille à 20 h
  remind_hour  INTEGER NOT NULL DEFAULT 0 CHECK (remind_hour IN (0,1)),    -- 1 h avant
  countdown    INTEGER NOT NULL DEFAULT 0 CHECK (countdown IN (0,1)),
  parents_only INTEGER NOT NULL DEFAULT 0 CHECK (parents_only IN (0,1)),
  created_by   INTEGER NOT NULL REFERENCES user(id),
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at   TEXT,
  deleted_at   TEXT,
  deleted_by   INTEGER REFERENCES user(id),
  CHECK (end_time IS NULL OR (start_time IS NOT NULL AND end_time > start_time)),
  CHECK (remind_hour = 0 OR start_time IS NOT NULL),
  CHECK (until_date IS NULL OR (repeat <> 'none' AND until_date >= start_date)),
  CHECK ((repeat = 'weekly') = (weekdays IS NOT NULL)),
  CHECK ((deleted_at IS NULL) = (deleted_by IS NULL))
);
CREATE INDEX idx_agenda_event_family ON agenda_event(family_id, deleted_at, start_date);

-- Personnes concernées (au moins une).
CREATE TABLE agenda_event_person (
  event_id INTEGER NOT NULL REFERENCES agenda_event(id) ON DELETE CASCADE,
  user_id  INTEGER NOT NULL REFERENCES user(id),
  PRIMARY KEY (event_id, user_id)
);

-- Une date retirée d'un rendez-vous répété (ex. pas de foot pendant les vacances).
CREATE TABLE agenda_event_skip (
  event_id   INTEGER NOT NULL REFERENCES agenda_event(id) ON DELETE CASCADE,
  date       TEXT    NOT NULL CHECK (date(date) = date),
  created_by INTEGER NOT NULL REFERENCES user(id),
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  PRIMARY KEY (event_id, date)
);

-- Rappels déjà envoyés : jamais deux fois le même rappel pour la même date.
CREATE TABLE agenda_reminder_sent (
  event_id INTEGER NOT NULL REFERENCES agenda_event(id) ON DELETE CASCADE,
  date     TEXT    NOT NULL,
  kind     TEXT    NOT NULL CHECK (kind IN ('eve','hour')),
  sent_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  PRIMARY KEY (event_id, date, kind)
);
