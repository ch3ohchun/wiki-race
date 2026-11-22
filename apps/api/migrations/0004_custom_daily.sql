-- Custom Daily ("每日客製"): a second daily challenge per date, raced from a
-- server-picked random start to each language's Politics article. It coexists
-- with the regular cross-language Daily, so a date can now carry two published
-- challenges — one per kind. Existing rows backfill to 'daily'.
ALTER TABLE challenges ADD COLUMN kind TEXT NOT NULL DEFAULT 'daily';

-- The one-challenge-per-date rule becomes one-per-(date, kind).
DROP INDEX idx_challenges_date;
CREATE UNIQUE INDEX idx_challenges_date_kind ON challenges (challenge_date, kind);
