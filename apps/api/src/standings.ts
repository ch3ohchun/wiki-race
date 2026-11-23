import { type DailyChallenge, getDailyLeaderboard } from "./daily";
import type { Env } from "./env";
import { ensureCustomDaily, ensureDailyChallenge } from "./live";
import { resolveSession } from "./session";
import { type CompareAs, dailyPercentile, politicsPercentile } from "./stats";

/*
 * Where a finished game stands against the others — what the result screen
 * shows. Every comparison is between runs of the same race (same start, target
 * and language): the Daily and the Custom Daily are one race each per day; in
 * Politics each start page is its own race. The run being placed is read from
 * the database, as the server recorded it, not taken from the client.
 */

/** The two once-a-day races with a board: the Daily and the Custom Daily ("每日客製"). */
export type DailyKind = "daily" | "custom";

/** The player's latest finished game in a mode: the one the result screen is about. */
export interface LastRun extends CompareAs {
  matchId: string;
  startPageId: number;
  steps: number;
  /** Whether it counts toward the mode's ranking (Politics: a drawn start, a human pace). */
  ranked: boolean;
}

export async function lastRun(
  env: Env,
  request: Request,
  mode: string,
  language: string,
): Promise<LastRun | null> {
  const user = await resolveSession(env, request, Date.now());
  if (user === null) return null;
  const row = await env.DB.prepare(
    `SELECT m.id AS match_id, m.start_page_id, mp.steps, mp.elapsed_ms, mp.is_ranked
       FROM match_players mp JOIN matches m ON m.id = mp.match_id
      WHERE mp.user_id = ? AND m.mode = ? AND m.wiki_language = ? AND mp.result != 'dnf'
      ORDER BY mp.finished_at DESC
      LIMIT 1`,
  )
    .bind(user.id, mode, language)
    .first<{ match_id: string; start_page_id: number; steps: number; elapsed_ms: number; is_ranked: number }>();
  if (row === null) return null;
  return {
    userId: user.id,
    matchId: row.match_id,
    startPageId: row.start_page_id,
    steps: row.steps,
    elapsedMs: row.elapsed_ms,
    ranked: row.is_ranked === 1,
  };
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Today's race of a kind in a language (published on first use), or null. */
function todaysChallenge(env: Env, kind: DailyKind, language: string): Promise<DailyChallenge | null> {
  return kind === "custom"
    ? ensureCustomDaily(env, today(), language)
    : ensureDailyChallenge(env, today(), language);
}

function query(request: Request): { language: string; steps: number | null } {
  const url = new URL(request.url);
  const steps = Number(url.searchParams.get("steps"));
  return {
    language: url.searchParams.get("lang") ?? "en",
    steps: Number.isInteger(steps) && steps >= 0 ? steps : null,
  };
}

/**
 * GET /api/politics/percentile?lang&steps — % of players from the same start
 * you beat, and how many others set out from there (`others`, so a first
 * explorer can be told so). Nothing to compare for an unranked run.
 */
export async function handlePoliticsPercentile(request: Request, env: Env): Promise<Response> {
  const { language, steps } = query(request);
  const run = await lastRun(env, request, "politics", language);
  // The run the client means: the same step count as the game it just finished.
  if (run === null || !run.ranked || (steps !== null && steps !== run.steps)) {
    return Response.json({ percentile: null, others: null });
  }
  return Response.json(await politicsPercentile(env, language, run.startPageId, run.steps, run));
}

export interface BoardRow {
  rank: number;
  name: string;
  steps: number;
  elapsedMs: number;
  /** Which of the player's finishes today this best run was (1 = their first). */
  attempt: number;
  /** This row is the player asking. */
  you: boolean;
}

export interface DailyStanding {
  /** Ranked players today in this language. */
  total: number;
  /** The player's ranked result (their best run today), if they have one; `thisRun` if it's the one just played. */
  you: { rank: number; steps: number; elapsedMs: number; attempt: number; thisRun: boolean } | null;
  top: BoardRow[];
}

/** Today's board around one player: their best run's rank among everyone, and the top `limit`. */
export async function dailyStanding(
  env: Env,
  challengeId: string,
  language: string,
  userId: string | null,
  lastMatchId: string | null,
  limit = 10,
): Promise<DailyStanding> {
  const [mine, board] = await Promise.all([
    env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM daily_results
                WHERE challenge_id = ?1 AND wiki_language = ?2 AND rank_eligible = 1) AS total,
              me.steps AS steps, me.elapsed_ms AS elapsed_ms, me.match_id AS match_id, me.best_attempt AS attempt,
              (SELECT COUNT(*) FROM daily_results d
                WHERE d.challenge_id = ?1 AND d.wiki_language = ?2 AND d.rank_eligible = 1
                  AND (d.steps < me.steps
                       OR (d.steps = me.steps AND (d.elapsed_ms < me.elapsed_ms
                           OR (d.elapsed_ms = me.elapsed_ms AND d.submitted_at < me.submitted_at))))) AS better
         FROM (SELECT 1)
         LEFT JOIN daily_results me
           ON me.challenge_id = ?1 AND me.wiki_language = ?2 AND me.user_id = ?3 AND me.rank_eligible = 1`,
    )
      .bind(challengeId, language, userId ?? "")
      .first<{
        total: number;
        steps: number | null;
        elapsed_ms: number | null;
        match_id: string | null;
        attempt: number | null;
        better: number;
      }>(),
    getDailyLeaderboard(env, challengeId, language, limit),
  ]);
  const you =
    mine === null || mine.steps === null || mine.elapsed_ms === null
      ? null
      : {
          rank: mine.better + 1,
          steps: mine.steps,
          elapsedMs: mine.elapsed_ms,
          attempt: mine.attempt ?? 1,
          thisRun: mine.match_id === lastMatchId,
        };
  return {
    total: mine?.total ?? 0,
    you,
    top: board.map((e) => ({
      rank: e.rank,
      name: e.displayName,
      steps: e.steps,
      elapsedMs: e.elapsedMs,
      attempt: e.attempt,
      you: userId !== null && e.userId === userId,
    })),
  };
}

/** GET /api/{daily,custom}/standing?lang — today's ranking for the result screen (no user ids). */
export async function handleDailyStanding(
  request: Request,
  env: Env,
  kind: DailyKind = "daily",
): Promise<Response> {
  const { language } = query(request);
  const challenge = await todaysChallenge(env, kind, language);
  if (challenge === null) return Response.json({ total: 0, you: null, top: [] } satisfies DailyStanding);
  const run = await lastRun(env, request, kind, language);
  return Response.json(
    await dailyStanding(env, challenge.challengeId, language, run?.userId ?? null, run?.matchId ?? null),
  );
}

/**
 * GET /api/{daily,custom}/percentile?lang&steps — % of today's other players
 * this run beats. Compared as the run the server recorded (time breaks ties;
 * you're not in your own pool) when it is the one the client means.
 */
export async function handleDailyPercentile(
  request: Request,
  env: Env,
  kind: DailyKind = "daily",
): Promise<Response> {
  const { language, steps } = query(request);
  if (steps === null) return Response.json({ percentile: null });
  const challenge = await todaysChallenge(env, kind, language);
  if (challenge === null) return Response.json({ percentile: null });
  const run = await lastRun(env, request, kind, language);
  return Response.json({
    percentile: await dailyPercentile(env, challenge.challengeId, language, steps, run?.steps === steps ? run : null),
  });
}
