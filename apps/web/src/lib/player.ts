/** The player's chosen display name, persisted in localStorage (default Anonymous). */

const KEY = "wikirace:name";
export const DEFAULT_NAME = "Anonymous";

export function getPlayerName(): string {
  try {
    const name = localStorage.getItem(KEY);
    return name !== null && name.trim() !== "" ? name : DEFAULT_NAME;
  } catch {
    return DEFAULT_NAME;
  }
}

/** The name the player chose, or null if they never set one (the share card then shows no name). */
export function getChosenName(): string | null {
  const name = getPlayerName();
  return name === DEFAULT_NAME ? null : name;
}

export function setPlayerName(name: string): void {
  try {
    localStorage.setItem(KEY, name.trim() === "" ? DEFAULT_NAME : name.trim());
  } catch {
    // ignore (private mode / storage disabled)
  }
}

export interface BestRecord {
  steps: number;
  elapsedMs: number;
}

/** The player's personal best for a mode (fewest steps, then fastest). */
export function getBest(mode: string): BestRecord | null {
  try {
    const raw = localStorage.getItem(`wikirace:best:${mode}`);
    return raw === null ? null : (JSON.parse(raw) as BestRecord);
  } catch {
    return null;
  }
}

/** Record a finish; returns the (possibly updated) best and whether it's new. */
export function updateBest(
  mode: string,
  steps: number,
  elapsedMs: number,
): { best: BestRecord; isNewBest: boolean } {
  const prev = getBest(mode);
  const isNewBest =
    prev === null || steps < prev.steps || (steps === prev.steps && elapsedMs < prev.elapsedMs);
  const best = isNewBest ? { steps, elapsedMs } : prev;
  if (isNewBest) {
    try {
      localStorage.setItem(`wikirace:best:${mode}`, JSON.stringify(best));
    } catch {
      // ignore
    }
  }
  return { best, isNewBest };
}
