-- Couplage d'une télé ou d'une tablette par QR code (décisions de Papa du 11 déc. 2026).
-- L'écran demande un couplage et affiche un QR code (et un code court de secours) ; un parent le scanne avec son téléphone
-- et confirme. L'écran récupère alors son code d'accès, une seule fois. Une demande vaut 10 minutes.
CREATE TABLE tv_pair_request (
  id           INTEGER PRIMARY KEY,
  code         TEXT    NOT NULL UNIQUE CHECK (length(code) = 6),          -- montré à l'écran (dans le QR code et en clair)
  secret_hash  TEXT    NOT NULL UNIQUE,                                     -- connu de l'écran seulement
  kind         TEXT    NOT NULL DEFAULT 'tv' CHECK (kind IN ('tv','tablet')),
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  expires_at   TEXT    NOT NULL,
  family_id    INTEGER REFERENCES family(id),
  device_id    INTEGER REFERENCES tv_device(id),
  approved_by  INTEGER REFERENCES user(id),
  approved_at  TEXT,
  token        TEXT,                                                        -- code d'accès, gardé jusqu'à ce que l'écran le récupère
  delivered_at TEXT
);
CREATE INDEX idx_tv_pair_expires ON tv_pair_request(expires_at);
