import { isAnomalousResult } from "./anti-cheat";
import { type DailyChallenge, dailyBoardSql, getDailyLeaderboard } from "./daily";
import type { Env } from "./env";
import { ensureCustomDaily, ensureDailyChallenge } from "./live";
import { ownerNamesParam, playerOf, playerSql } from "./owner";
import { resolveSession } from "./session";
import { type CompareAs, dailyPercentile, politicsPercentile } from "./stats";

/*
 * Where a finished game stands against the others — what the result screen
 * shows. Every comparison is between runs of the same race (same start, target
 * and language): the Daily and the Custom Daily are one race each per day; in
 * Politics each start page is its own race; a Solo race is its two pages, which
 * a challenge link lets friends race too. The run being placed is read from
 * the database, as the server recorded it, not taken from the client. A player
 * is a browser, except that all the owner's browsers are one (see owner.ts).
 */

/** A Wikipedia page id as a query parameter may carry one: a positive integer. */
export function isPageId(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

/**
 * A page id taken from a query parameter: a plain positive decimal integer, or
 * null for anything else. Number() alone would accept "1e3" (→1000), "0x10"
 * (→16), " 10 " (→10) and "0o17" (→15); a real page id is only decimal digits.
 */
export function pageIdParam(raw: string | null): number | null {
  if (raw === null || !/^[0-9]+$/.test(raw)) return null;
  const n = Number(raw);
  return isPageId(n) ? n : null;
}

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
    player: playerOf(env, user),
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

/**
 * Today's board around one player (see owner.ts playerOf): their best run's rank
 * among everyone's best runs, and the top `limit`.
 */
export async function dailyStanding(
  env: Env,
  challengeId: string,
  language: string,
  player: string | null,
  lastMatchId: string | null,
  limit = 10,
): Promise<DailyStanding> {
  const [mine, board] = await Promise.all([
    env.DB.prepare(
      `WITH board AS (${dailyBoardSql(4)})
       SELECT (SELECT COUNT(*) FROM board) AS total,
              me.user_id AS user_id, me.steps AS steps, me.elapsed_ms AS elapsed_ms, me.match_id AS match_id,
              me.best_attempt AS attempt,
              (SELECT COUNT(*) FROM board d
                WHERE d.steps < me.steps
                   OR (d.steps = me.steps AND (d.elapsed_ms < me.elapsed_ms
                       OR (d.elapsed_ms = me.elapsed_ms AND (d.submitted_at < me.submitted_at
                           OR (d.submitted_at = me.submitted_at AND d.user_id < me.user_id)))))) AS better
         FROM (SELECT 1)
         LEFT JOIN board me ON me.player = ?3`,
    )
      .bind(challengeId, language, player ?? "", ownerNamesParam(env))
      .first<{
        total: number;
        user_id: string | null;
        steps: number | null;
        elapsed_ms: number | null;
        match_id: string | null;
        attempt: number | null;
        better: number;
      }>(),
    getDailyLeaderboard(env, challengeId, language, limit),
  ]);
  // The board row that is the player's best (for the owner: their best browser's).
  const mineOnBoard = mine?.user_id ?? null;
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
      you: mineOnBoard !== null && e.userId === mineOnBoard,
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
    await dailyStanding(env, challenge.challengeId, language, run?.player ?? null, run?.matchId ?? null),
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
  // Mirror Politics: only the ranked run the client just finished has a
  // percentile. An anomalous/unranked run, or a step count that isn't that run's
  // (stale or forged), compares to nothing — and must never let the player into
  // their own pool (which `as: null` would, by excluding user_id != "").
  if (run === null || !run.ranked || steps !== run.steps) {
    return Response.json({ percentile: null });
  }
  return Response.json({
    percentile: await dailyPercentile(env, challenge.challengeId, language, run.steps, run),
  });
}

/**
 * The modes whose races are just their two pages: Solo — drawn with the dice
 * ("solo"), typed in ("pick") or a boat on the Solo page's sea ("boat") — a
 * challenge link's game (raced like Solo), and Politics.
 */
export const PAIR_MODES = ["solo", "pick", "boat", "challenge", "politics"] as const;

/** PAIR_MODES as an SQL list, for `m.mode IN (…)`. */
export const PAIR_MODES_SQL = PAIR_MODES.map((mode) => `'${mode}'`).join(", ");

/**
 * Different players who must reach a boat's target for it to dock (boats.ts).
 * It lives here — the one place the client learns it, via a race's `needed` — so
 * the result screen's boat note never hard-codes a crew size that could drift.
 */
export const DOCK_CREW = 3;

/** At most this many finishes of one race are read: far more than any race gets. */
const PAIR_RUNS_READ = 5000;

interface PairRun {
  /** Who ran it (see owner.ts playerOf). */
  player: string;
  name: string;
  steps: number;
  elapsedMs: number;
  finishedAt: number;
  /** Which of the player's finishes of this race it was (1 = their first). */
  attempt: number;
}

/**
 * The board of one race outside the dailies: the same two pages in the same
 * language, raced in Solo, through a challenge link or in Politics — so a
 * player and the friends they sent the race to are compared. Each player's best run counts once (fewest steps,
 * then fastest, then first), with which of their finishes it was; a finish at
 * an inhuman pace doesn't count. `thisRun`: your best is your latest finish.
 */
/** A race's board, and how many different players have set out on it (finished or not). */
export interface PairStanding extends DailyStanding {
  tried: number;
  /** Players a boat of this race needs to dock (DOCK_CREW) — the result screen's boat note uses it. */
  needed: number;
}

export async function pairStanding(
  env: Env,
  language: string,
  startPageId: number,
  targetPageId: number,
  player: string | null,
  limit = 10,
): Promise<PairStanding> {
  const owners = ownerNamesParam(env);
  const [{ results }, triedRow] = await Promise.all([
    env.DB.prepare(
      `SELECT ${playerSql("mp.user_id", 4)} AS player, u.display_name, mp.steps, mp.elapsed_ms, mp.finished_at
         FROM matches m
         JOIN match_players mp ON mp.match_id = m.id
         JOIN users u ON u.id = mp.user_id
        WHERE m.wiki_language = ?1 AND m.start_page_id = ?2 AND m.target_page_id = ?3
          AND m.mode IN (${PAIR_MODES_SQL})
          AND mp.finished_at IS NOT NULL AND mp.elapsed_ms IS NOT NULL
        ORDER BY mp.finished_at
        LIMIT ${PAIR_RUNS_READ}`,
    )
      .bind(language, startPageId, targetPageId, owners)
      .all<{ player: string; display_name: string; steps: number; elapsed_ms: number; finished_at: number }>(),
    env.DB.prepare(
      `SELECT COUNT(DISTINCT ${playerSql("mp.user_id", 4)}) AS tried
         FROM matches m
         JOIN match_players mp ON mp.match_id = m.id
         JOIN users u ON u.id = mp.user_id
        WHERE m.wiki_language = ?1 AND m.start_page_id = ?2 AND m.target_page_id = ?3
          AND m.mode IN (${PAIR_MODES_SQL})`,
    )
      .bind(language, startPageId, targetPageId, owners)
      .first<{ tried: number }>(),
  ]);

  const finishes = new Map<string, number>();
  const best = new Map<string, PairRun>();
  for (const row of results) {
    const attempt = (finishes.get(row.player) ?? 0) + 1;
    finishes.set(row.player, attempt);
    if (isAnomalousResult(row.steps, row.elapsed_ms)) continue;
    const kept = best.get(row.player);
    if (
      kept === undefined ||
      row.steps < kept.steps ||
      (row.steps === kept.steps && row.elapsed_ms < kept.elapsedMs)
    ) {
      best.set(row.player, {
        player: row.player,
        name: row.display_name,
        steps: row.steps,
        elapsedMs: row.elapsed_ms,
        finishedAt: row.finished_at,
        attempt,
      });
    }
  }

  const ranked = [...best.values()].sort(
    (a, b) =>
      a.steps - b.steps ||
      a.elapsedMs - b.elapsedMs ||
      a.finishedAt - b.finishedAt ||
      (a.player < b.player ? -1 : a.player > b.player ? 1 : 0), // a stable final key
  );
  const mine = player === null ? -1 : ranked.findIndex((run) => run.player === player);
  const me = ranked[mine];
  return {
    tried: triedRow?.tried ?? 0,
    needed: DOCK_CREW,
    total: ranked.length,
    you:
      me === undefined
        ? null
        : {
            rank: mine + 1,
            steps: me.steps,
            elapsedMs: me.elapsedMs,
            attempt: me.attempt,
            thisRun: me.attempt === finishes.get(me.player),
          },
    top: ranked.slice(0, limit).map((run, i) => ({
      rank: i + 1,
      name: run.name,
      steps: run.steps,
      elapsedMs: run.elapsedMs,
      attempt: run.attempt,
      you: run.player === player,
    })),
  };
}

/** GET /api/solo/standing?lang&from&to — a Solo race's board (see pairStanding); no user ids. */
export async function handlePairStanding(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const language = url.searchParams.get("lang") ?? "en";
  const from = pageIdParam(url.searchParams.get("from"));
  const to = pageIdParam(url.searchParams.get("to"));
  // Two distinct page ids, like the start endpoint (index.ts linkedPair) — a race
  // to its own start is never real, so reject it rather than answer an empty board.
  if (from === null || to === null || from === to) {
    return Response.json({ error: "bad_race" }, { status: 400 });
  }
  const user = await resolveSession(env, request, Date.now());
  return Response.json(await pairStanding(env, language, from, to, user === null ? null : playerOf(env, user)));
}
