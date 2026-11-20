-- WikiRace initial schema (PRD §7). D1 / SQLite.
-- Conventions: ids/uuids = TEXT, page ids / counts / booleans (0|1) / timestamps
-- (epoch ms) = INTEGER, dates = TEXT 'YYYY-MM-DD'.

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  display_name  TEXT NOT NULL,
  locale        TEXT NOT NULL DEFAULT 'en',
  is_guest      INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL
);

CREATE TABLE sessions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  token_hash  TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_sessions_token_hash ON sessions(token_hash);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE challenges (
  id                 TEXT PRIMARY KEY,
  challenge_date     TEXT NOT NULL,
  start_concept_id   TEXT NOT NULL,
  target_concept_id  TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'draft',
  published_at       INTEGER
);
-- One global challenge per UTC date (PRD §3.1).
CREATE UNIQUE INDEX idx_challenges_date ON challenges(challenge_date);

CREATE TABLE challenge_localizations (
  id               TEXT PRIMARY KEY,
  challenge_id     TEXT NOT NULL REFERENCES challenges(id),
  wiki_language    TEXT NOT NULL,
  start_page_id    INTEGER NOT NULL,
  target_page_id   INTEGER NOT NULL,
  ruleset_version  TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending',
  UNIQUE (challenge_id, wiki_language)
);

CREATE TABLE rooms (
  id                TEXT PRIMARY KEY,
  invite_code_hash  TEXT NOT NULL,
  room_type         TEXT NOT NULL,
  host_user_id      TEXT REFERENCES users(id),
  status            TEXT NOT NULL DEFAULT 'open',
  created_at        INTEGER NOT NULL,
  expires_at        INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_rooms_invite_code_hash ON rooms(invite_code_hash);

CREATE TABLE matches (
  id               TEXT PRIMARY KEY,
  room_id          TEXT REFERENCES rooms(id),
  challenge_id     TEXT REFERENCES challenges(id),
  mode             TEXT NOT NULL,
  wiki_language    TEXT NOT NULL,
  start_page_id    INTEGER NOT NULL,
  target_page_id   INTEGER NOT NULL,
  ruleset_version  TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending',
  started_at       INTEGER,
  finished_at      INTEGER
);
CREATE INDEX idx_matches_challenge ON matches(challenge_id);
CREATE INDEX idx_matches_room ON matches(room_id);

CREATE TABLE match_players (
  match_id     TEXT NOT NULL REFERENCES matches(id),
  user_id      TEXT NOT NULL REFERENCES users(id),
  steps        INTEGER,
  elapsed_ms   INTEGER,
  finished_at  INTEGER,
  result       TEXT,
  is_ranked    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (match_id, user_id)
);
CREATE INDEX idx_match_players_user ON match_players(user_id);

CREATE TABLE navigation_events (
  id                TEXT PRIMARY KEY,
  match_id          TEXT NOT NULL REFERENCES matches(id),
  user_id           TEXT NOT NULL REFERENCES users(id),
  action_id         TEXT NOT NULL,
  sequence_number   INTEGER NOT NULL,
  from_page_id      INTEGER NOT NULL,
  to_page_id        INTEGER NOT NULL,
  page_revision_id  INTEGER NOT NULL,
  server_timestamp  INTEGER NOT NULL,
  -- Each action applies at most once per player per match (idempotency).
  UNIQUE (match_id, user_id, action_id)
);
CREATE INDEX idx_nav_events_seq ON navigation_events(match_id, user_id, sequence_number);

CREATE TABLE daily_results (
  id             TEXT PRIMARY KEY,
  challenge_id   TEXT NOT NULL REFERENCES challenges(id),
  wiki_language  TEXT NOT NULL,
  user_id        TEXT NOT NULL REFERENCES users(id),
  match_id       TEXT NOT NULL REFERENCES matches(id),
  steps          INTEGER NOT NULL,
  elapsed_ms     INTEGER NOT NULL,
  rank_eligible  INTEGER NOT NULL DEFAULT 1,
  submitted_at   INTEGER NOT NULL,
  -- One ranked submission per player, per language, per daily challenge (PRD §7.9).
  UNIQUE (challenge_id, wiki_language, user_id)
);
CREATE INDEX idx_daily_results_board
  ON daily_results(challenge_id, wiki_language, steps, elapsed_ms, submitted_at);

CREATE TABLE ghost_records (
  id               TEXT PRIMARY KEY,
  source_match_id  TEXT NOT NULL REFERENCES matches(id),
  wiki_language    TEXT NOT NULL,
  start_page_id    INTEGER NOT NULL,
  target_page_id   INTEGER NOT NULL,
  ruleset_version  TEXT NOT NULL,
  path_data_key    TEXT NOT NULL,
  visibility       TEXT NOT NULL DEFAULT 'public',
  created_at       INTEGER NOT NULL
);
-- Ghost selection must match start, target, language and ruleset (PRD §3.5).
CREATE INDEX idx_ghost_lookup
  ON ghost_records(wiki_language, start_page_id, target_page_id, ruleset_version);

CREATE TABLE share_cards (
  id          TEXT PRIMARY KEY,
  match_id    TEXT NOT NULL REFERENCES matches(id),
  template    TEXT NOT NULL,
  format      TEXT NOT NULL,
  object_key  TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_share_cards_match ON share_cards(match_id);
