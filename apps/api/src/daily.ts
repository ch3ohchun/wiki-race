import { isAnomalousResult } from "./anti-cheat";
import type { Env } from "./env";
import { ownerNamesParam, playerSql } from "./owner";

export interface DailyChallenge {
  challengeId: string;
  wikiLanguage: string;
  startPageId: number;
  targetPageId: number;
  rulesetVersion: string;
}

/**
 * Today's active challenge localization for a language, or null if unavailable.
 * `kind` selects which daily — the cross-language Daily ('daily', default) or the
 * Custom Daily ('custom'), which can share the date.
 */
export async function getDailyChallenge(
  env: Env,
  utcDate: string,
  language: string,
  kind: string = "daily",
): Promise<DailyChallenge | null> {
  const row = await env.DB.prepare(
    `SELECT c.id AS challenge_id, cl.wiki_language, cl.start_page_id, cl.target_page_id, cl.ruleset_version
       FROM challenges c
       JOIN challenge_localizations cl ON cl.challenge_id = c.id
      WHERE c.challenge_date = ? AND cl.wiki_language = ? AND c.kind = ?
        AND c.status = 'published' AND cl.status = 'active'`,
  )
    .bind(utcDate, language, kind)
    .first<{
      challenge_id: string;
      wiki_language: string;
      start_page_id: number;
      target_page_id: number;
      ruleset_version: string;
    }>();

  if (row === null) return null;
  return {
    challengeId: row.challenge_id,
    wikiLanguage: row.wiki_language,
    startPageId: row.start_page_id,
    targetPageId: row.target_page_id,
    rulesetVersion: row.ruleset_version,
  };
}

export interface DailySubmission {
  challengeId: string;
  wikiLanguage: string;
  userId: string;
  matchId: string;
  steps: number;
  elapsedMs: number;
  finished: boolean;
}

export type SubmitReason =
  | "ranked" // the player's first finish of this daily
  | "improved" // a replay that beat their stored best
  | "kept" // a replay that didn't: their earlier run stays
  | "duplicate" // this very run was already recorded
  | "not_finished"
  | "anomalous";

export interface SubmitResult {
  /** Whether this run is now the player's ranked result for the daily. */
  ranked: boolean;
  reason: SubmitReason;
}

/** SQL: the incoming run (`excluded`) beats the stored one: it ranks and that doesn't, or it's quicker. */
const BEATS_STORED = `(excluded.rank_eligible > daily_results.rank_eligible
    OR (excluded.rank_eligible = daily_results.rank_eligible
        AND (excluded.steps < daily_results.steps
             OR (excluded.steps = daily_results.steps AND excluded.elapsed_ms < daily_results.elapsed_ms))))`;

function storedIfBetter(column: string): string {
  return `${column} = CASE WHEN ${BEATS_STORED} THEN excluded.${column} ELSE daily_results.${column} END`;
}

/**
 * Record a finished daily run. Each player has one row per (challenge,
 * language): their best run of the day — fewest steps, then fastest — so a
 * replay can improve it. Every finish counts as an attempt, and `best_attempt`
 * says which one the stored run was (the board shows "2nd try"). A run the
 * pace check flags is kept only while nothing better exists, and never ranks.
 * Unfinished runs aren't recorded (PRD §3.1, §7.9).
 */
export async function submitDailyResult(
  env: Env,
  submission: DailySubmission,
  now = Date.now(),
): Promise<SubmitResult> {
  if (!submission.finished) {
    return { ranked: false, reason: "not_finished" };
  }

  // Impossible/implausible results are stored but excluded from leaderboards.
  const anomalous = isAnomalousResult(submission.steps, submission.elapsedMs);

  // All SET expressions read the stored row as it was before this update.
  // Dedup on BOTH the stored best (`match_id`) and the last run submitted
  // (`last_match_id`): a repeated settlement of either is a no-op, so a retry
  // can't inflate `attempts`. A genuinely new replay (a different match) still
  // differs from both and counts. `last_match_id` always tracks the latest run.
  const row = await env.DB.prepare(
    `INSERT INTO daily_results
       (id, challenge_id, wiki_language, user_id, match_id, steps, elapsed_ms, rank_eligible, submitted_at, attempts, best_attempt, last_match_id)
       VALUES (?,?,?,?,?,?,?,?,?,1,1,?)
     ON CONFLICT (challenge_id, wiki_language, user_id) DO UPDATE SET
       attempts = daily_results.attempts + 1,
       best_attempt = CASE WHEN ${BEATS_STORED} THEN daily_results.attempts + 1 ELSE daily_results.best_attempt END,
       last_match_id = excluded.match_id,
       ${storedIfBetter("match_id")},
       ${storedIfBetter("steps")},
       ${storedIfBetter("elapsed_ms")},
       ${storedIfBetter("rank_eligible")},
       ${storedIfBetter("submitted_at")}
     WHERE daily_results.match_id != excluded.match_id
       AND daily_results.last_match_id != excluded.match_id
     RETURNING match_id, attempts`,
  )
    .bind(
      crypto.randomUUID(),
      submission.challengeId,
      submission.wikiLanguage,
      submission.userId,
      submission.matchId,
      submission.steps,
      submission.elapsedMs,
      anomalous ? 0 : 1,
      now,
      submission.matchId,
    )
    .first<{ match_id: string; attempts: number }>();

  // No row back: this same run was recorded before (a repeated settlement).
  if (row === null) return { ranked: !anomalous, reason: "duplicate" };
  if (anomalous) return { ranked: false, reason: "anomalous" };
  if (row.match_id !== submission.matchId) return { ranked: false, reason: "kept" };
  return { ranked: true, reason: row.attempts === 1 ? "ranked" : "improved" };
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  displayName: string;
  steps: number;
  elapsedMs: number;
  submittedAt: number;
  /** Which of the player's finishes today this best run was (1 = their first). */
  attempt: number;
}

/**
 * SQL: the ranked rows of one board, a challenge (?1) in a language (?2), one
 * per player. daily_results already holds one row per browser; the owner's
 * browsers (ownerNamesParam at ?`owners`, see owner.ts) are one player, so only
 * their best row stays, picked the way the board orders everyone: steps↑,
 * elapsed↑, submit time↑, then user id. Each row is a daily_results row with
 * the player's `display_name` and `player`. Meant for `WITH board AS (…)`.
 */
export function dailyBoardSql(owners: number): string {
  const player = playerSql("dr.user_id", owners);
  return `SELECT * FROM (
            SELECT dr.*, u.display_name, ${player} AS player,
                   ROW_NUMBER() OVER (PARTITION BY ${player}
                                      ORDER BY dr.steps, dr.elapsed_ms, dr.submitted_at, dr.user_id) AS nth
              FROM daily_results dr
              JOIN users u ON u.id = dr.user_id
             WHERE dr.challenge_id = ?1 AND dr.wiki_language = ?2 AND dr.rank_eligible = 1
          ) WHERE nth = 1`;
}

/**
 * Per-language leaderboard for a challenge: each player's best run (see
 * dailyBoardSql), sorted by steps↑, elapsed↑, then server submit time↑ (PRD §3.1).
 * Never includes paths.
 */
export async function getDailyLeaderboard(
  env: Env,
  challengeId: string,
  wikiLanguage: string,
  limit = 100,
): Promise<LeaderboardEntry[]> {
  const { results } = await env.DB.prepare(
    `WITH board AS (${dailyBoardSql(4)})
     SELECT user_id, display_name, steps, elapsed_ms, submitted_at, best_attempt
       FROM board
      ORDER BY steps ASC, elapsed_ms ASC, submitted_at ASC, user_id ASC
      LIMIT ?3`,
  )
    .bind(challengeId, wikiLanguage, limit, ownerNamesParam(env))
    .all<{
      user_id: string;
      display_name: string;
      steps: number;
      elapsed_ms: number;
      submitted_at: number;
      best_attempt: number;
    }>();

  return results.map((r, i) => ({
    rank: i + 1,
    userId: r.user_id,
    displayName: r.display_name,
    steps: r.steps,
    elapsedMs: r.elapsed_ms,
    submittedAt: r.submitted_at,
    attempt: r.best_attempt,
  }));
}

/** A daily challenge for date D ends at the end of UTC day D. */
export function isChallengeEnded(challengeDate: string, now: number): boolean {
  const currentUtcDate = new Date(now).toISOString().slice(0, 10);
  return currentUtcDate > challengeDate; // lexical compare is valid for YYYY-MM-DD
}

/**
 * A player's navigation path for a daily result — only revealed AFTER the
 * challenge has ended (PRD §3.1). Returns null if hidden or not found.
 */
export async function getDailyPath(
  env: Env,
  challengeId: string,
  wikiLanguage: string,
  userId: string,
  now: number,
): Promise<Array<{ fromPageId: number; toPageId: number }> | null> {
  const challenge = await env.DB.prepare("SELECT challenge_date FROM challenges WHERE id = ?")
    .bind(challengeId)
    .first<{ challenge_date: string }>();
  if (challenge === null || !isChallengeEnded(challenge.challenge_date, now)) {
    return null;
  }

  const entry = await env.DB.prepare(
    "SELECT match_id FROM daily_results WHERE challenge_id = ? AND wiki_language = ? AND user_id = ?",
  )
    .bind(challengeId, wikiLanguage, userId)
    .first<{ match_id: string }>();
  if (entry === null) return null;

  const { results } = await env.DB.prepare(
    "SELECT from_page_id, to_page_id FROM navigation_events WHERE match_id = ? AND user_id = ? ORDER BY sequence_number",
  )
    .bind(entry.match_id, userId)
    .all<{ from_page_id: number; to_page_id: number }>();

  return results.map((r) => ({ fromPageId: r.from_page_id, toPageId: r.to_page_id }));
}
