import type { Env } from "./env";

/*
 * The owner: the person who runs the game. There are no accounts, so everywhere
 * else a player is a browser (its guest session); the owner's browsers are told
 * apart by the name they play under, which nobody else may take (profile.ts).
 * The stats page counts them apart from everyone (owner-stats.ts), and wherever
 * players are counted or ranked (the boards, the percentiles, the boats) they
 * are ONE player: trying the game on a phone and a laptop never takes two
 * places on a board, nor brings a boat in alone.
 */

/** The name the owner plays under, used when STATS_OWNER_NAMES isn't set. */
const DEFAULT_OWNER_NAMES = ["ch3ohchun"];

/**
 * ASCII-only lowercase — fold A–Z, leave everything else — to MATCH SQLite's
 * LOWER() used in `ownerIs`. JS `.toLowerCase()` folds full Unicode (É→é), which
 * SQLite does not, so a non-ASCII owner name folded in JS would never equal the
 * SQL-folded display name. Folding both the same way keeps them in agreement
 * (names differing only in a non-ASCII letter's case still can't match — an
 * inherent SQLite limit the owner avoids by configuring the exact case).
 */
function asciiLower(value: string): string {
  return value.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

/** Player names whose browsers are the owner's: STATS_OWNER_NAMES, comma-separated (ASCII-case-insensitive). */
export function ownerNames(env: Env): string[] {
  const configured = (env.STATS_OWNER_NAMES ?? "")
    .split(",")
    .map((name) => asciiLower(name.trim()))
    .filter((name) => name !== "");
  return configured.length > 0 ? configured : DEFAULT_OWNER_NAMES;
}

/** Whether a (cleaned) display name is one of the owner's, by the same ASCII fold as the SQL. */
export function isOwnerName(env: Env, name: string): boolean {
  return ownerNames(env).includes(asciiLower(name));
}

/** The owner's names as the one JSON array that {@link ownerIs} and {@link playerSql} take as a parameter. */
export function ownerNamesParam(env: Env): string {
  return JSON.stringify(ownerNames(env));
}

/** SQL: the row's player is (or isn't) the owner. `u` is their users row; ownerNamesParam is bound at ?`param`. */
export function ownerIs(yes: boolean, param: number): string {
  return `LOWER(u.display_name) ${yes ? "IN" : "NOT IN"} (SELECT value FROM json_each(?${param}))`;
}

/** The player all of the owner's browsers are. Never a user id: those are UUIDs. */
export const OWNER_PLAYER = "~owner";

/**
 * SQL: the player a row belongs to — OWNER_PLAYER for the owner's browsers,
 * else the browser's own user id (`userIdColumn`). Same table and parameter as
 * {@link ownerIs}.
 */
export function playerSql(userIdColumn: string, param: number): string {
  return `CASE WHEN ${ownerIs(true, param)} THEN '${OWNER_PLAYER}' ELSE ${userIdColumn} END`;
}

/** The player a signed-in browser is (see {@link playerSql}). */
export function playerOf(env: Env, user: { id: string; displayName: string }): string {
  return isOwnerName(env, user.displayName) ? OWNER_PLAYER : user.id;
}
