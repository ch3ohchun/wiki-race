-- A Solo race's board (standings.ts pairStanding) reads every finish of one
-- race: the same start and target pages in the same language. A challenge link
-- sends friends to the same race. Additive only.
CREATE INDEX IF NOT EXISTS idx_matches_pair ON matches(wiki_language, start_page_id, target_page_id);
