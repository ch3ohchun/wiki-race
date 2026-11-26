-- `last_match_id` records the player's most recently SUBMITTED run for a daily,
-- not just their stored best (`match_id`). Settlement can re-run (a retry/alarm
-- re-settles before the room is marked finished) and re-submit the SAME run; the
-- counter must not inflate. Deduping on both the stored best and the last run
-- makes a repeated settlement of either a no-op, while a genuinely new replay
-- (a different match) still counts. Existing rows start at '' (pre-fix history).
ALTER TABLE daily_results ADD COLUMN last_match_id TEXT NOT NULL DEFAULT '';
