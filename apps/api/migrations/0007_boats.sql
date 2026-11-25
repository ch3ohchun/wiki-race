-- The boats on the Solo page's sea: races (two pages of the curated pool) the
-- game puts out for everyone to sail, so more players race the same two pages.
-- A boat is docked once enough different players have reached its target, and
-- retired if it stays out too long; either way its race's board stays.
-- How many have tried or reached it is read from the games themselves (matches),
-- so a boat row only says which race it is and when it came and went.
-- Additive: a new table and its indexes.
CREATE TABLE IF NOT EXISTS boats (
  id              TEXT PRIMARY KEY,
  wiki_language   TEXT NOT NULL,
  start_page_id   INTEGER NOT NULL,
  target_page_id  INTEGER NOT NULL,
  start_title     TEXT NOT NULL,
  target_title    TEXT NOT NULL,
  launched_at     INTEGER NOT NULL,
  docked_at       INTEGER,
  retired_at      INTEGER
);

-- One boat per race, ever: a docked or retired race isn't put out again.
CREATE UNIQUE INDEX IF NOT EXISTS idx_boats_race ON boats(wiki_language, start_page_id, target_page_id);
-- The boats at sea, and the harbor's latest arrivals, per language.
CREATE INDEX IF NOT EXISTS idx_boats_sea ON boats(wiki_language, docked_at, retired_at);
