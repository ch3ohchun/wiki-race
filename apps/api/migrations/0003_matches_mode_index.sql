-- Percentile queries (stats.ts) filter matches by mode + wiki_language; without
-- this index each result screen scanned the whole matches table. Additive only.
CREATE INDEX IF NOT EXISTS idx_matches_mode_lang ON matches(mode, wiki_language);
