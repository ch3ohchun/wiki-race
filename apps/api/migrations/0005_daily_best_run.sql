-- Daily results keep each player's BEST run of the day (fewest steps, then
-- fastest) instead of only the first finish, so a replay can improve it.
-- `attempts` counts the player's finishes of that daily and `best_attempt`
-- says which of them the stored run was, so the board can show "2nd try".
-- Additive: inserts from older code get the defaults (a first finish).
ALTER TABLE daily_results ADD COLUMN attempts INTEGER NOT NULL DEFAULT 1;
ALTER TABLE daily_results ADD COLUMN best_attempt INTEGER NOT NULL DEFAULT 1;
