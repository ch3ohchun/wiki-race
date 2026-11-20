import type { Env } from "./env";

export interface DailyChallenge {
  challengeId: string;
  wikiLanguage: string;
  startPageId: number;
  targetPageId: number;
  rulesetVersion: string;
}

/** Today's active challenge localization for a language, or null if unavailable. */
export async function getDailyChallenge(
  env: Env,
  utcDate: string,
  language: string,
): Promise<DailyChallenge | null> {
  const row = await env.DB.prepare(
    `SELECT c.id AS challenge_id, cl.wiki_language, cl.start_page_id, cl.target_page_id, cl.ruleset_version
       FROM challenges c
       JOIN challenge_localizations cl ON cl.challenge_id = c.id
      WHERE c.challenge_date = ? AND cl.wiki_language = ?
        AND c.status = 'published' AND cl.status = 'active'`,
  )
    .bind(utcDate, language)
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

export type SubmitReason = "ranked" | "not_finished" | "already_submitted";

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
      1,
      now,
    )
    .run();

  const inserted = (result.meta.changes ?? 0) > 0;
  return inserted ? { ranked: true, reason: "ranked" } : { ranked: false, reason: "already_submitted" };
}
