import { DEFAULT_MATCH_LIMIT_MS, FINISH_WINDOW_MS } from "./constants";

/** Hard match deadline: start time + limit (PRD §4.3). */
export function matchDeadline(startedAt: number, limitMs: number = DEFAULT_MATCH_LIMIT_MS): number {
  return startedAt + limitMs;
}

/** Deadline for the opponent once the first player has finished (PRD §4.3). */
export function finishWindowDeadline(firstFinishedAt: number): number {
  return firstFinishedAt + FINISH_WINDOW_MS;
}

/**
 * Latest server time a still-racing player may legally finish: the earlier of
 * the hard match deadline and the post-first-finish window (if anyone finished).
 */
export function effectiveDeadline(
  startedAt: number,
  firstFinishedAt: number | null,
  limitMs: number = DEFAULT_MATCH_LIMIT_MS,
): number {
  const hard = matchDeadline(startedAt, limitMs);
  if (firstFinishedAt === null) return hard;
  return Math.min(hard, finishWindowDeadline(firstFinishedAt));
}

/** Whether a finish at `now` is still within the allowed window. */
export function canFinishAt(
  now: number,
  startedAt: number,
  firstFinishedAt: number | null,
  limitMs: number = DEFAULT_MATCH_LIMIT_MS,
): boolean {
  return now <= effectiveDeadline(startedAt, firstFinishedAt, limitMs);
}
