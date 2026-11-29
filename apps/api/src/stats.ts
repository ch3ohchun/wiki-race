import { dailyBoardSql } from "./daily";
import type { Env } from "./env";
import { ownerNamesParam, playerSql } from "./owner";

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

/**
 * The player whose run is being compared (see owner.ts playerOf): left out of
 * the pool they're compared with, every one of their browsers.
 */
export interface CompareAs {
  player: string;
  elapsedMs: number;
}

/**
 * % of the other ranked Daily players (same challenge + language, each with
 * their best run: see dailyBoardSql) whose result is worse: more steps, or as
 * many steps in more time. Without `as` it falls back to steps alone over everyone.
 */
export async function dailyPercentile(
  env: Env,
  challengeId: string,
  language: string,
  steps: number,
  as?: CompareAs | null,
): Promise<number | null> {
  const row = await env.DB.prepare(
    `WITH board AS (${dailyBoardSql(4)})
     SELECT COUNT(*) AS total,
            SUM(CASE WHEN steps * ${STEP_WEIGHT} + elapsed_ms > ?3 THEN 1 ELSE 0 END) AS beaten
       FROM board
      WHERE player != ?5`,
  )
    .bind(challengeId, language, runKey(steps, as?.elapsedMs), ownerNamesParam(env), as?.player ?? "")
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
 * Each player counts once (the owner's browsers are one: see owner.ts), with
 * their best run (fewest steps, then fastest); only ranked runs count (a
 * system-drawn start, at a human pace).
 */
export async function politicsPercentile(
  env: Env,
  language: string,
  startPageId: number,
  steps: number,
  as: CompareAs,
): Promise<StartComparison> {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN best > ?1 THEN 1 ELSE 0 END) AS beaten
       FROM (SELECT ${playerSql("mp.user_id", 5)} AS player, MIN(mp.steps * ${STEP_WEIGHT} + mp.elapsed_ms) AS best
               FROM matches m
               JOIN match_players mp ON mp.match_id = m.id
               JOIN users u ON u.id = mp.user_id
              WHERE m.mode = 'politics' AND m.wiki_language = ?2 AND m.start_page_id = ?3
                AND mp.is_ranked = 1
              GROUP BY player)
      WHERE player != ?4`,
  )
    .bind(runKey(steps, as.elapsedMs), language, startPageId, as.player, ownerNamesParam(env))
    .first<{ total: number; beaten: number | null }>();
  return { percentile: toPercentile(row), others: row?.total ?? 0 };
}
