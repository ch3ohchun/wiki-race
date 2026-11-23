import type { LinkSnapshot } from "./snapshot";

export interface PlayerProgress {
  readonly currentPageId: number;
  readonly steps: number;
  readonly path: readonly number[];
  /** Server timestamp when the target was reached, or null if still racing. */
  readonly finishedAt: number | null;
  /** Action ids already applied — guarantees each move counts at most once. */
  readonly appliedActionIds: readonly string[];
}

export function initialProgress(startPageId: number): PlayerProgress {
  return {
    currentPageId: startPageId,
    steps: 0,
    path: [startPageId],
    finishedAt: null,
    appliedActionIds: [],
  };
}

export interface NavigateCommand {
  readonly actionId: string;
  readonly fromPageId: number;
  /** Redirect-resolved canonical target id (redirects add no extra step, PRD §4.2). */
  readonly toPageId: number;
  readonly serverTime: number;
}

export type MoveRejection =
  | "duplicate" // actionId already applied — idempotent, not an error
  | "already_finished"
  | "out_of_sync" // fromPageId does not match current page
  | "illegal_link"
  // The link leads back to the page the player is on — on Wikipedia, a redirect
  // to this article (another name for it, or one of its sections). Not a move.
  | "same_page";

export interface MoveResult {
  readonly accepted: boolean;
  readonly rejection: MoveRejection | null;
  readonly progress: PlayerProgress;
  readonly finished: boolean;
}

/**
 * Apply a single navigation against the authoritative progress. Pure: returns
 * a new progress on success, the unchanged progress on rejection/duplicate.
 */
export function applyMove(
  progress: PlayerProgress,
  command: NavigateCommand,
  snapshot: LinkSnapshot,
  targetPageId: number,
): MoveResult {
  // Idempotency: a repeated actionId never advances the state or counts twice.
  if (progress.appliedActionIds.includes(command.actionId)) {
    return {
      accepted: true,
      rejection: "duplicate",
      progress,
      finished: progress.finishedAt !== null,
    };
  }
  if (progress.finishedAt !== null) {
    return { accepted: false, rejection: "already_finished", progress, finished: true };
  }
  if (command.fromPageId !== progress.currentPageId) {
    return { accepted: false, rejection: "out_of_sync", progress, finished: false };
  }
  if (!snapshot.isLegalMove(command.fromPageId, command.toPageId)) {
    return { accepted: false, rejection: "illegal_link", progress, finished: false };
  }
  if (command.toPageId === command.fromPageId) {
    return { accepted: false, rejection: "same_page", progress, finished: false };
  }

  const finished = command.toPageId === targetPageId;
  const next: PlayerProgress = {
    currentPageId: command.toPageId,
    steps: progress.steps + 1,
    path: [...progress.path, command.toPageId],
    finishedAt: finished ? command.serverTime : null,
    appliedActionIds: [...progress.appliedActionIds, command.actionId],
  };
  return { accepted: true, rejection: null, progress: next, finished };
}

export type GameEvent =
  | ({ readonly kind: "navigate" } & NavigateCommand)
  | { readonly kind: "refresh" }
  | { readonly kind: "reconnect" };

/**
 * Replay an event stream to the resulting progress. Refresh and reconnect
 * events never change steps (PRD §4.2); rejected and duplicate navigations
 * leave the state untouched.
 */
export function replay(
  events: readonly GameEvent[],
  snapshot: LinkSnapshot,
  startPageId: number,
  targetPageId: number,
): PlayerProgress {
  let progress = initialProgress(startPageId);
  for (const event of events) {
    if (event.kind === "navigate") {
      const result = applyMove(progress, event, snapshot, targetPageId);
      progress = result.progress;
    }
    // refresh / reconnect: no step change, no state change.
  }
  return progress;
}
