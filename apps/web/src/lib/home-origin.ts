/** Where the game lives. */
export const HOME_ORIGIN = "https://wikirace.win";

/**
 * The game's first address. It still serves the game (old links, old tabs),
 * but browsers keep cookies and saved names per address, so playing there
 * makes a second player out of the same person.
 */
const OLD_PRODUCTION_HOST = "wikirace.ch3ohchun.workers.dev";

/**
 * The same page at the game's home — path, query and fragment kept — when
 * `href` is on the old production address; null anywhere else (home itself,
 * staging, a dev server).
 */
export function movedTo(href: string): string | null {
  const url = new URL(href);
  if (url.hostname !== OLD_PRODUCTION_HOST) return null;
  return `${HOME_ORIGIN}${url.pathname}${url.search}${url.hash}`;
}
