/** Ruleset version frozen per match; bumped when scoring/navigation rules change. */
export const RULESET_VERSION = "v1";

/** After the first player finishes, the opponent has this long to finish (PRD §4.3). */
export const FINISH_WINDOW_MS = 60_000;

/** Default hard match duration cap (PRD §4.3). */
export const DEFAULT_MATCH_LIMIT_MS = 600_000;
