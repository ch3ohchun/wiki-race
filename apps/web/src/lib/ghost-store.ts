import type { GhostStep } from "../game/ghost";

/**
 * Your best run on a specific puzzle, stored locally so you can race your own
 * "ghost". Keyed by the exact route (start+target+language+mode), so a ghost
 * only appears when you replay the same puzzle — which is what the Daily
 * challenge gives you (a fixed route for the whole day) and "play again" within
 * a session. It never surfaces someone else's run and never leaves the device.
 */
export interface GhostRun {
  steps: number;
  path: GhostStep[];
}

export function ghostKey(
  mode: string,
  language: string,
  startPageId: number,
  targetPageId: number,
): string {
  return `wikirace:ghost:${mode}:${language}:${startPageId}:${targetPageId}`;
}

export function getGhostRun(key: string): GhostRun | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as GhostRun;
    if (!Array.isArray(parsed.path) || typeof parsed.steps !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * At most this many routes keep a ghost: every Politics or Solo game is a new
 * route, so without a cap the browser would collect one forever per game.
 */
export const MAX_GHOSTS = 30;
/** The ghost keys, least recently saved first. */
const INDEX_KEY = "wikirace:ghosts";
const GHOST_PREFIX = "wikirace:ghost:";

function readIndex(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(INDEX_KEY) ?? "null") as unknown;
    if (Array.isArray(parsed)) return parsed.filter((k): k is string => typeof k === "string");
  } catch {
    // rebuilt below
  }
  // No index yet (ghosts saved before the cap existed): adopt them as they are.
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key !== null && key.startsWith(GHOST_PREFIX)) keys.push(key);
  }
  return keys;
}

/** Note `key` as the newest ghost and let go of the oldest beyond the cap. */
function remember(key: string): void {
  const index = readIndex().filter((k) => k !== key);
  index.push(key);
  while (index.length > MAX_GHOSTS) localStorage.removeItem(index.shift()!);
  localStorage.setItem(INDEX_KEY, JSON.stringify(index));
}

/** Save the run only if it beats the stored one (fewer steps). Returns true if saved. */
export function saveGhostRun(key: string, run: GhostRun): boolean {
  try {
    const existing = getGhostRun(key);
    if (existing !== null && existing.steps <= run.steps) return false;
    localStorage.setItem(key, JSON.stringify(run));
    remember(key);
    return true;
  } catch {
    return false;
  }
}
