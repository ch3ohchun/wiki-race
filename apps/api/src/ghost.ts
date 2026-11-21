import type { Env } from "./env";

export interface GhostStep {
  toPageId: number;
  /** Milliseconds since match start — enables faithful replay (PRD §3.5). */
  relativeMs: number;
}

interface GhostPathData {
  startPageId: number;
  targetPageId: number;
  steps: GhostStep[];
}

const GHOST_TTL_SECONDS = 30 * 24 * 60 * 60;

export type GhostVisibility = "public" | "official" | "private";

export interface RecordGhostParams {
  sourceMatchId: string;
  wikiLanguage: string;
  startPageId: number;
  targetPageId: number;
  rulesetVersion: string;
  path: GhostStep[];
  /** "official" marks a curated demo record — never impersonates a real player. */
  visibility?: GhostVisibility;
}

export interface Ghost {
  id: string;
  wikiLanguage: string;
  startPageId: number;
  targetPageId: number;
  rulesetVersion: string;
  visibility: GhostVisibility;
  path: GhostStep[];
}

/**
 * Persist a finished player's path as a ghost. The path blob goes to KV (R2 is
 * BLOCKED on the free plan; path_data_key is the storage key either way).
 */
export async function recordGhost(
  env: Env,
  params: RecordGhostParams,
  now = Date.now(),
): Promise<string> {
  const id = crypto.randomUUID();
  const pathDataKey = `ghost:${id}`;
  const pathData: GhostPathData = {
    startPageId: params.startPageId,
    targetPageId: params.targetPageId,
    steps: params.path,
  };
  // Player ghosts are only useful while someone replays the same start→target
  // pair, so they expire (KV storage would otherwise grow with every finished
  // game). Curated "official" ghosts are permanent.
  const visibility = params.visibility ?? "public";
  try {
    await env.CACHE.put(
      pathDataKey,
      JSON.stringify(pathData),
      visibility === "official" ? undefined : { expirationTtl: GHOST_TTL_SECONDS },
    );
  } catch {
    // Without its path the row would be useless — skip it rather than fail the
    // settlement of the match that produced it.
    return id;
  }

  await env.DB.prepare(
    "INSERT INTO ghost_records (id, source_match_id, wiki_language, start_page_id, target_page_id, ruleset_version, path_data_key, visibility, created_at) VALUES (?,?,?,?,?,?,?,?,?)",
  )
    .bind(
      id,
      params.sourceMatchId,
      params.wikiLanguage,
      params.startPageId,
      params.targetPageId,
      params.rulesetVersion,
      pathDataKey,
      visibility,
      now,
    )
    .run();
  return id;
}

export interface GhostQuery {
  wikiLanguage: string;
  startPageId: number;
  targetPageId: number;
  rulesetVersion: string;
}

/** Find a ghost matching start + target + language + ruleset (PRD §3.5). */
export async function findGhost(
  env: Env,
  query: GhostQuery,
  now = Date.now(),
): Promise<Ghost | null> {
  // Skip player ghosts whose KV path has expired (a margin early, so a row is
  // never chosen just as its data disappears); official ghosts never expire.
  const oldestLive = now - (GHOST_TTL_SECONDS - 60 * 60) * 1000;
  const row = await env.DB.prepare(
    `SELECT id, path_data_key, visibility
       FROM ghost_records
      WHERE wiki_language = ? AND start_page_id = ? AND target_page_id = ? AND ruleset_version = ?
        AND (visibility = 'official' OR created_at > ?)
      ORDER BY created_at ASC
      LIMIT 1`,
  )
    .bind(query.wikiLanguage, query.startPageId, query.targetPageId, query.rulesetVersion, oldestLive)
    .first<{ id: string; path_data_key: string; visibility: string }>();
  if (row === null) return null;

  const raw = await env.CACHE.get(row.path_data_key);
  if (raw === null) return null;
  const pathData = JSON.parse(raw) as GhostPathData;

  return {
    id: row.id,
    wikiLanguage: query.wikiLanguage,
    startPageId: query.startPageId,
    targetPageId: query.targetPageId,
    rulesetVersion: query.rulesetVersion,
    visibility: row.visibility as GhostVisibility,
    path: pathData.steps,
  };
}
