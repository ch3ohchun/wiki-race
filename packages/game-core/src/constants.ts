/** Ruleset version frozen per match; bumped when scoring/navigation rules change. */
export const RULESET_VERSION = "v1";

/** After the first player finishes, the opponent has this long to finish (PRD §4.3). */
export const FINISH_WINDOW_MS = 60_000;

/** Default hard match duration cap (PRD §4.3) — head-to-head matches. */
export const DEFAULT_MATCH_LIMIT_MS = 600_000;

/**
 * Cap for single-player games (solo/daily/politics). Nobody is waiting on an
 * opponent, so it only exists to close games that were left open; 10 minutes
 * cut off players who were still clicking.
 */
export const SOLO_MATCH_LIMIT_MS = 30 * 60_000;
