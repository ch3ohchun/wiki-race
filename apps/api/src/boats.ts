import { MIN_MS_PER_STEP } from "./anti-cheat";
import type { Env } from "./env";
import { ownerNamesParam, playerSql } from "./owner";
import { DOCK_CREW, PAIR_MODES_SQL } from "./standings";

// DOCK_CREW lives in standings.ts (the one place the client learns it); re-exported
// here where it reads naturally, and so existing importers keep working.
export { DOCK_CREW };

/*
 * The boats on the Solo page's sea. A boat is a race — two pages of the curated
 * pool — that the game puts out for everyone, so that many players race the same
 * two pages and its board fills up (a random draw almost never repeats: the pool
 * has hundreds of pages, so hundreds of thousands of races). The Solo page
 * starts players on a boat they haven't sailed yet, so most games land on the
 * same few races.
 *
 * A boat docks once DOCK_CREW different players have reached its target at a
 * human pace (all the owner's browsers are one player: see owner.ts); one still
 * out after MAX_AT_SEA_MS is brought back. Either way a new one is put out, so
 * FLEET_SIZE are always at sea, and the race's board stays. Who set out and who
 * arrived is read from the games themselves (any mode whose race is just its
 * two pages), never stored twice.
 *
 * Boats come only from the curated pool, chosen by the game: the sea is shown to
 * everyone, so it never shows a page a player typed in.
 */

/** Boats out at once, per language. */
export const FLEET_SIZE = 6;
/** A boat still out after this long is brought back, to make room for another. */
export const MAX_AT_SEA_MS = 7 * 24 * 60 * 60_000;
/** The harbor lists this many of the latest arrivals. */
export const HARBOR_SIZE = 5;

/** A race to put out as a boat: two pool pages and the titles the reader shows. */
export interface BoatRace {
  startPageId: number;
  targetPageId: number;
  startTitle: string;
  targetTitle: string;
}

/**
 * Puts out new boats: up to `count` races not in `used` (race keys, see
 * {@link raceKey}) — fewer, or none, when it can't draw them right now.
 */
export type Launcher = (language: string, count: number, used: ReadonlySet<string>) => Promise<BoatRace[]>;

export function raceKey(startPageId: number, targetPageId: number): string {
  return `${startPageId}:${targetPageId}`;
}

/** A boat at sea as the Solo page shows it. */
export interface BoatView {
  from: number;
  to: number;
  startTitle: string;
  targetTitle: string;
  /** Different players who set out on it, finished or not. */
  tried: number;
  /** Different players who reached its target (it docks at DOCK_CREW). */
  docked: number;
  /** The fewest steps anyone needed, or null if nobody arrived yet. */
  bestSteps: number | null;
  /** The player asking: reached its target, set out without arriving, or not yet. */
  you: "docked" | "tried" | null;
}

/** A boat that docked, with the first players who brought it in. */
export interface HarborView {
  from: number;
  to: number;
  startTitle: string;
  targetTitle: string;
  dockedAt: number;
  bestSteps: number | null;
  /** The names of the first DOCK_CREW players to arrive, in order. */
  crew: string[];
}

export interface Fleet {
  /** Players a boat needs to dock (DOCK_CREW). */
  needed: number;
  boats: BoatView[];
  harbor: HarborView[];
}

interface BoatRow {
  id: string;
  start_page_id: number;
  target_page_id: number;
  start_title: string;
  target_title: string;
  launched_at: number;
  docked_at: number | null;
}

interface Sailor {
  /** Who (see owner.ts playerOf): a browser, or all the owner's browsers together. */
  player: string;
  name: string;
  /** Fewest steps of their human-paced finishes; null if they never arrived. */
  bestSteps: number | null;
  /** When they first arrived. */
  reachedAt: number | null;
}

/** A finish that counts: it reached the target, at a pace a person can manage (see anti-cheat.ts). */
const REACHED = `mp.finished_at IS NOT NULL AND mp.elapsed_ms IS NOT NULL AND mp.steps >= 1 AND mp.elapsed_ms >= mp.steps * ${MIN_MS_PER_STEP}`;

/** Everyone who set out on each of these races, by race key. */
async function sailors(
  env: Env,
  language: string,
  races: Array<{ start: number; target: number }>,
): Promise<Map<string, Sailor[]>> {
  const out = new Map<string, Sailor[]>();
  if (races.length === 0) return out;
  // One statement per race (in one round trip): each is a lookup on the
  // (language, start, target) index whatever the planner knows about the table.
  // The owner's browsers group as one sailor, under one of their names.
  const query = env.DB.prepare(
    `SELECT ${playerSql("mp.user_id", 4)} AS player, MIN(u.display_name) AS name,
            MIN(CASE WHEN ${REACHED} THEN mp.steps END) AS best_steps,
            MIN(CASE WHEN ${REACHED} THEN mp.finished_at END) AS reached_at
       FROM matches m
       JOIN match_players mp ON mp.match_id = m.id
       JOIN users u ON u.id = mp.user_id
      WHERE m.wiki_language = ?1 AND m.start_page_id = ?2 AND m.target_page_id = ?3
        AND m.mode IN (${PAIR_MODES_SQL})
      GROUP BY player`,
  );
  const owners = ownerNamesParam(env);
  const answers = await env.DB.batch<{
    player: string;
    name: string;
    best_steps: number | null;
    reached_at: number | null;
  }>(races.map((r) => query.bind(language, r.start, r.target, owners)));
  races.forEach((race, i) => {
    out.set(
      raceKey(race.start, race.target),
      (answers[i]?.results ?? []).map((row) => ({
        player: row.player,
        name: row.name,
        bestSteps: row.best_steps,
        reachedAt: row.reached_at,
      })),
    );
  });
  return out;
}

/** How a race has gone: who tried, who arrived (first first), its best, and where the asking player is. */
function voyage(list: Sailor[] | undefined, player: string | null) {
  const all = list ?? [];
  const crew = all
    .filter((s) => s.bestSteps !== null)
    .sort((a, b) => (a.reachedAt ?? 0) - (b.reachedAt ?? 0));
  const mine = player === null ? undefined : all.find((s) => s.player === player);
  return {
    tried: all.length,
    crew,
    bestSteps: crew.length === 0 ? null : Math.min(...crew.map((s) => s.bestSteps!)),
    you: mine === undefined ? null : mine.bestSteps !== null ? ("docked" as const) : ("tried" as const),
  };
}

async function boatsAtSea(env: Env, language: string): Promise<BoatRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT id, start_page_id, target_page_id, start_title, target_title, launched_at, docked_at
       FROM boats
      WHERE wiki_language = ?1 AND docked_at IS NULL AND retired_at IS NULL
      ORDER BY launched_at`,
  )
    .bind(language)
    .all<BoatRow>();
  return results;
}

/** Every race ever put out in this language (a race is never put out twice). */
async function usedRaces(env: Env, language: string): Promise<Set<string>> {
  const { results } = await env.DB.prepare(
    "SELECT start_page_id, target_page_id FROM boats WHERE wiki_language = ?1",
  )
    .bind(language)
    .all<{ start_page_id: number; target_page_id: number }>();
  return new Set(results.map((r) => raceKey(r.start_page_id, r.target_page_id)));
}

/**
 * Keep the sea of one language: dock the boats whose crew has arrived, bring
 * back the ones out too long, and put out new ones until FLEET_SIZE are out.
 * Returns the boats still out (with how each has gone so far). Two requests
 * at once may both put boats out; the sea is then briefly a little fuller.
 */
async function keepSea(
  env: Env,
  language: string,
  now: number,
  launch: Launcher,
): Promise<{ out: BoatRow[]; voyages: Map<string, Sailor[]> }> {
  const sea = await boatsAtSea(env, language);
  const voyages = await sailors(
    env,
    language,
    sea.map((b) => ({ start: b.start_page_id, target: b.target_page_id })),
  );
  const changes: D1PreparedStatement[] = [];
  const out: BoatRow[] = [];
  for (const boat of sea) {
    const { crew } = voyage(voyages.get(raceKey(boat.start_page_id, boat.target_page_id)), null);
    if (crew.length >= DOCK_CREW) {
      changes.push(
        env.DB.prepare("UPDATE boats SET docked_at = ?2 WHERE id = ?1 AND docked_at IS NULL").bind(boat.id, now),
      );
    } else if (now - boat.launched_at >= MAX_AT_SEA_MS) {
      changes.push(
        env.DB.prepare("UPDATE boats SET retired_at = ?2 WHERE id = ?1 AND retired_at IS NULL").bind(boat.id, now),
      );
    } else {
      out.push(boat);
    }
  }
  if (changes.length > 0) await env.DB.batch(changes);

  if (out.length < FLEET_SIZE) {
    const used = await usedRaces(env, language);
    const fresh = await launch(language, FLEET_SIZE - out.length, used).catch(() => []);
    const added: BoatRow[] = [];
    for (const race of fresh) {
      const key = raceKey(race.startPageId, race.targetPageId);
      if (used.has(key) || race.startPageId === race.targetPageId) continue;
      used.add(key);
      added.push({
        id: crypto.randomUUID(),
        start_page_id: race.startPageId,
        target_page_id: race.targetPageId,
        start_title: race.startTitle,
        target_title: race.targetTitle,
        launched_at: now,
        docked_at: null,
      });
    }
    if (added.length > 0) {
      await env.DB.batch(
        added.map((b) =>
          env.DB.prepare(
            `INSERT OR IGNORE INTO boats (id, wiki_language, start_page_id, target_page_id, start_title, target_title, launched_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
          ).bind(b.id, language, b.start_page_id, b.target_page_id, b.start_title, b.target_title, b.launched_at),
        ),
      );
      out.push(...added);
    }
  }
  return { out, voyages };
}

async function harbor(env: Env, language: string): Promise<HarborView[]> {
  const { results } = await env.DB.prepare(
    `SELECT id, start_page_id, target_page_id, start_title, target_title, launched_at, docked_at
       FROM boats
      WHERE wiki_language = ?1 AND docked_at IS NOT NULL
      ORDER BY docked_at DESC
      LIMIT ${HARBOR_SIZE}`,
  )
    .bind(language)
    .all<BoatRow>();
  const voyages = await sailors(
    env,
    language,
    results.map((b) => ({ start: b.start_page_id, target: b.target_page_id })),
  );
  return results.map((b) => {
    const v = voyage(voyages.get(raceKey(b.start_page_id, b.target_page_id)), null);
    return {
      from: b.start_page_id,
      to: b.target_page_id,
      startTitle: b.start_title,
      targetTitle: b.target_title,
      dockedAt: b.docked_at ?? 0,
      bestSteps: v.bestSteps,
      crew: v.crew.slice(0, DOCK_CREW).map((s) => s.name),
    };
  });
}

/**
 * The sea of one language for the Solo page (kept full first: see keepSea), the
 * boats closest to docking first, and the harbor's latest arrivals. `you` on
 * each boat is the asking player's own voyage on it (`player`: see owner.ts
 * playerOf; none without a session).
 */
export async function fleet(
  env: Env,
  language: string,
  player: string | null,
  now: number,
  launch: Launcher,
): Promise<Fleet> {
  // The sea first: a boat that docks now is the harbor's newest arrival.
  const { out, voyages } = await keepSea(env, language, now, launch);
  const arrivals = await harbor(env, language);
  const boats = out
    .map((b) => {
      const v = voyage(voyages.get(raceKey(b.start_page_id, b.target_page_id)), player);
      return {
        view: {
          from: b.start_page_id,
          to: b.target_page_id,
          startTitle: b.start_title,
          targetTitle: b.target_title,
          tried: v.tried,
          docked: v.crew.length,
          bestSteps: v.bestSteps,
          you: v.you,
        } satisfies BoatView,
        launchedAt: b.launched_at,
      };
    })
    .sort((a, b) => b.view.docked - a.view.docked || b.view.tried - a.view.tried || a.launchedAt - b.launchedAt)
    .slice(0, FLEET_SIZE)
    .map((b) => b.view);
  return { needed: DOCK_CREW, boats, harbor: arrivals };
}
