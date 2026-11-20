export interface PlayerResult {
  readonly playerId: string;
  readonly finished: boolean;
  /** Steps taken; null if the player did not finish. */
  readonly steps: number | null;
  /** finishedAt - startedAt in ms; null if the player did not finish. */
  readonly elapsedMs: number | null;
  /** Absolute server timestamp of finish; null if the player did not finish. */
  readonly serverFinishedAt: number | null;
}

/**
 * Ordering of results, best first (PRD §4.2). Finished players rank above
 * those who did not finish; among finishers: fewest steps, then shortest
 * elapsed time, then earliest server finish time. Also used for leaderboards.
 */
export function compareResults(a: PlayerResult, b: PlayerResult): number {
  if (a.finished !== b.finished) return a.finished ? -1 : 1;
  if (!a.finished) return 0; // both DNF — equal
  if (a.steps !== b.steps) return (a.steps ?? 0) - (b.steps ?? 0);
  if (a.elapsedMs !== b.elapsedMs) return (a.elapsedMs ?? 0) - (b.elapsedMs ?? 0);
  return (a.serverFinishedAt ?? 0) - (b.serverFinishedAt ?? 0);
}

export type Outcome = "win" | "lose" | "draw" | "dnf";

export interface RankedResult {
  readonly playerId: string;
  /** 1-based competition rank; all non-finishers share the trailing rank. */
  readonly rank: number;
  readonly outcome: Outcome;
}

/** Rank a set of results, assigning competition ranks and win/lose/draw/dnf. */
export function rankPlayers(results: readonly PlayerResult[]): RankedResult[] {
  const finishers = results.filter((r) => r.finished);
  const dnfRank = finishers.length + 1;

  const withRank = results.map((r) => {
    if (!r.finished) return { playerId: r.playerId, rank: dnfRank, finished: false };
    const strictlyBetter = finishers.filter(
      (other) => other.playerId !== r.playerId && compareResults(other, r) < 0,
    ).length;
    return { playerId: r.playerId, rank: strictlyBetter + 1, finished: true };
  });

  const winnerCount = withRank.filter((r) => r.finished && r.rank === 1).length;

  return withRank.map((r) => ({
    playerId: r.playerId,
    rank: r.rank,
    outcome: !r.finished ? "dnf" : r.rank === 1 ? (winnerCount > 1 ? "draw" : "win") : "lose",
  }));
}

/** Sort results best-first for a leaderboard. */
export function sortForLeaderboard(results: readonly PlayerResult[]): PlayerResult[] {
  return [...results].sort(compareResults);
}
