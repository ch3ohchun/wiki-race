import { isAnomalousResult } from "./anti-cheat";
import type { Env } from "./env";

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

export type SubmitReason = "ranked" | "not_finished" | "already_submitted" | "anomalous";

export interface SubmitResult {
  ranked: boolean;
  reason: SubmitReason;
}

/**
 * Submit a daily result. Only the first finished submission per
 * (challenge, language, player) ranks; unfinished never ranks, and replays are
 * practice (the unique key rejects them without overwriting). PRD §3.1, §7.9.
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
  const rankEligible = anomalous ? 0 : 1;

  const result = await env.DB.prepare(
    `INSERT OR IGNORE INTO daily_results
       (id, challenge_id, wiki_language, user_id, match_id, steps, elapsed_ms, rank_eligible, submitted_at)
       VALUES (?,?,?,?,?,?,?,?,?)`,
  )
    .bind(
      crypto.randomUUID(),
      submission.challengeId,
      submission.wikiLanguage,
      submission.userId,
      submission.matchId,
      submission.steps,
      submission.elapsedMs,
      rankEligible,
      now,
    )
    .run();

  const inserted = (result.meta.changes ?? 0) > 0;
  if (!inserted) return { ranked: false, reason: "already_submitted" };
  return anomalous ? { ranked: false, reason: "anomalous" } : { ranked: true, reason: "ranked" };
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  displayName: string;
  steps: number;
  elapsedMs: number;
  submittedAt: number;
}

/**
 * Per-language leaderboard for a challenge, sorted by steps↑, elapsed↑, then
 * server submit time↑ (PRD §3.1). Never includes navigation paths.
 */
export async function getDailyLeaderboard(
  env: Env,
  challengeId: string,
  wikiLanguage: string,
  limit = 100,
): Promise<LeaderboardEntry[]> {
  const { results } = await env.DB.prepare(
    `SELECT dr.user_id, u.display_name, dr.steps, dr.elapsed_ms, dr.submitted_at
       FROM daily_results dr
       JOIN users u ON u.id = dr.user_id
      WHERE dr.challenge_id = ? AND dr.wiki_language = ? AND dr.rank_eligible = 1
      ORDER BY dr.steps ASC, dr.elapsed_ms ASC, dr.submitted_at ASC
      LIMIT ?`,
  )
    .bind(challengeId, wikiLanguage, limit)
    .all<{
      user_id: string;
      display_name: string;
      steps: number;
      elapsed_ms: number;
      submitted_at: number;
    }>();

  return results.map((r, i) => ({
    rank: i + 1,
    userId: r.user_id,
    displayName: r.display_name,
    steps: r.steps,
    elapsedMs: r.elapsed_ms,
    submittedAt: r.submitted_at,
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
