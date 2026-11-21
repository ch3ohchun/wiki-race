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

/** Save the run only if it beats the stored one (fewer steps). Returns true if saved. */
export function saveGhostRun(key: string, run: GhostRun): boolean {
  try {
    const existing = getGhostRun(key);
    if (existing !== null && existing.steps <= run.steps) return false;
    localStorage.setItem(key, JSON.stringify(run));
    return true;
  } catch {
    return false;
  }
}
