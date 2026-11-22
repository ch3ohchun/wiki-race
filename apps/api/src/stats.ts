import type { Env } from "./env";

/** Need at least this many other players before a percentile is meaningful. */
const MIN_SAMPLE = 3;

/**
 * Results order like the leaderboards: fewer steps first, then less time. Both
 * are folded into one number so SQL can compare them in one go (a game lasts at
 * most half an hour, far below the weight of one step).
 */
const STEP_WEIGHT = 1_000_000_000;

/** A run to compare with the others; with no time known, a tie on steps isn't a win. */
function runKey(steps: number, elapsedMs: number | undefined): number {
  return steps * STEP_WEIGHT + (elapsedMs ?? STEP_WEIGHT - 1);
}

function toPercentile(row: { total: number; beaten: number | null } | null): number | null {
  if (row === null || row.total < MIN_SAMPLE) return null;
  return Math.round((100 * (row.beaten ?? 0)) / row.total);
}

/** The player whose run is being compared: left out of the pool they're compared with. */
export interface CompareAs {
  userId: string;
  elapsedMs: number;
}

/**
 * % of the other ranked Daily players (same challenge + language) whose result
 * is worse: more steps, or as many steps in more time. Without `as` it falls
 * back to steps alone over everyone.
 */
export async function dailyPercentile(
  env: Env,
  challengeId: string,
  language: string,
  steps: number,
  as?: CompareAs | null,
): Promise<number | null> {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN steps * ${STEP_WEIGHT} + elapsed_ms > ? THEN 1 ELSE 0 END) AS beaten
       FROM daily_results
      WHERE challenge_id = ? AND wiki_language = ? AND rank_eligible = 1 AND user_id != ?`,
  )
    .bind(runKey(steps, as?.elapsedMs), challengeId, language, as?.userId ?? "")
    .first<{ total: number; beaten: number | null }>();
  return toPercentile(row);
}

export interface StartComparison {
  /** % of the others you beat; null until at least MIN_SAMPLE others have played this start. */
  percentile: number | null;
  /** How many other players have a ranked finish from this start. */
  others: number;
}

/**
 * Politics ("all currents lead to state") from one start page: only players who
 * set out from the same article face the same race, so only they are compared.
 * Each player counts once, with their best run (fewest steps, then fastest);
 * only ranked runs count (a system-drawn start, at a human pace).
 */
export async function politicsPercentile(
  env: Env,
  language: string,
  startPageId: number,
  steps: number,
  as: CompareAs,
): Promise<StartComparison> {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN best > ? THEN 1 ELSE 0 END) AS beaten
       FROM (SELECT MIN(mp.steps * ${STEP_WEIGHT} + mp.elapsed_ms) AS best
               FROM matches m JOIN match_players mp ON mp.match_id = m.id
              WHERE m.mode = 'politics' AND m.wiki_language = ? AND m.start_page_id = ?
                AND mp.is_ranked = 1 AND mp.user_id != ?
              GROUP BY mp.user_id)`,
  )
    .bind(runKey(steps, as.elapsedMs), language, startPageId, as.userId)
    .first<{ total: number; beaten: number | null }>();
  return { percentile: toPercentile(row), others: row?.total ?? 0 };
}
