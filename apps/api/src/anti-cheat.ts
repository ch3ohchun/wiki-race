/** Minimum plausible time per navigation (ms); faster than this is bot-like. */
export const MIN_MS_PER_STEP = 300;

/**
 * Flag impossible/implausible results so they are excluded from leaderboards
 * (marked not rank-eligible, not deleted) — PRD §9.3 anti-cheat.
 */
export function isAnomalousResult(steps: number, elapsedMs: number): boolean {
  if (!Number.isFinite(steps) || steps < 1) return true;
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return true;
  // Superhuman pace: too few milliseconds per navigation.
  if (elapsedMs < steps * MIN_MS_PER_STEP) return true;
  return false;
}
