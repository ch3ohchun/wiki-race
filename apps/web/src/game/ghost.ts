/** Clearly marks ghost opponents as historical replays, never live players (PRD §3.5). */
export const GHOST_LABEL = "歷史紀錄";

export interface GhostStep {
  toPageId: number;
  relativeMs: number;
}

export interface Ghost {
  id: string;
  wikiLanguage: string;
  startPageId: number;
  targetPageId: number;
  rulesetVersion: string;
  visibility: string;
  path: GhostStep[];
}

export interface GhostState {
  stepIndex: number;
  currentPageId: number;
  finished: boolean;
}

/** The ghost's position at a given elapsed time (pure; drives replay). */
export function ghostStateAt(
  path: readonly GhostStep[],
  startPageId: number,
  targetPageId: number,
  elapsedMs: number,
): GhostState {
  let stepIndex = 0;
  let currentPageId = startPageId;
  for (const step of path) {
    if (step.relativeMs <= elapsedMs) {
      stepIndex += 1;
      currentPageId = step.toPageId;
    } else {
      break;
    }
  }
  return { stepIndex, currentPageId, finished: currentPageId === targetPageId };
}

type TimerId = ReturnType<typeof setTimeout>;

interface Scheduler {
  setTimeout: (fn: () => void, ms: number) => TimerId;
  clearTimeout: (id: TimerId) => void;
}

const defaultScheduler: Scheduler = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => {
    globalThis.clearTimeout(id);
  },
};

export interface GhostReplayHandle {
  stop: () => void;
}

/**
 * Replay a ghost on its original timeline, invoking `onUpdate` at each step's
 * relative timestamp (plus an immediate initial state).
 */
export function createGhostReplay(
  path: readonly GhostStep[],
  startPageId: number,
  targetPageId: number,
  onUpdate: (state: GhostState) => void,
  scheduler: Scheduler = defaultScheduler,
): GhostReplayHandle {
  onUpdate({ stepIndex: 0, currentPageId: startPageId, finished: startPageId === targetPageId });

  const timers: TimerId[] = [];
  path.forEach((step, index) => {
    const id = scheduler.setTimeout(() => {
      onUpdate({
        stepIndex: index + 1,
        currentPageId: step.toPageId,
        finished: step.toPageId === targetPageId,
      });
    }, step.relativeMs);
    timers.push(id);
  });

  return {
    stop: () => {
      for (const id of timers) scheduler.clearTimeout(id);
    },
  };
}

export type OpponentChoice = { mode: "ghost"; ghost: Ghost } | { mode: "solo" };

/** Choose a ghost opponent, or fall back to Solo when none is available (PRD §3.5). */
export function resolveOpponent(response: { available: boolean; ghost?: Ghost }): OpponentChoice {
  if (response.available && response.ghost !== undefined) {
    return { mode: "ghost", ghost: response.ghost };
  }
  return { mode: "solo" };
}
