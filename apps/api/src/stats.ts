import type { Env } from "./env";

/** Need at least this many finishers before a percentile is meaningful. */
const MIN_SAMPLE = 3;

function toPercentile(row: { total: number; beaten: number | null } | null): number | null {
  if (row === null || row.total < MIN_SAMPLE) return null;
  return Math.round((100 * (row.beaten ?? 0)) / row.total);
}

/** % of finished Politics players (same language) you beat by step count. */
export async function politicsPercentile(
  env: Env,
  language: string,
  steps: number,
): Promise<number | null> {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN mp.steps > ? THEN 1 ELSE 0 END) AS beaten
       FROM match_players mp JOIN matches m ON m.id = mp.match_id
      WHERE m.mode = 'politics' AND m.wiki_language = ? AND mp.result != 'dnf'`,
  )
    .bind(steps, language)
    .first<{ total: number; beaten: number | null }>();
  return toPercentile(row);
}

/** % of ranked Daily players (challenge + language) you beat by step count. */
export async function dailyPercentile(
  env: Env,
  challengeId: string,
  language: string,
  steps: number,
): Promise<number | null> {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN steps > ? THEN 1 ELSE 0 END) AS beaten
       FROM daily_results
      WHERE challenge_id = ? AND wiki_language = ? AND rank_eligible = 1`,
  )
    .bind(steps, challengeId, language)
    .first<{ total: number; beaten: number | null }>();
  return toPercentile(row);
}
