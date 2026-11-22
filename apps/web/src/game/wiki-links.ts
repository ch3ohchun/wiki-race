/**
 * Decode an anchor href to an in-wiki page title, or null if the link is not an
 * in-wiki page link (external, fragment-only, a red link, or a MediaWiki script
 * path like /w/index.php). Mirrors `hrefToTitle` in @wikirace/wikipedia.
 *
 * Whether the title is a legal move is decided by membership in the article's
 * `links`, which the server builds from Wikipedia's own link data (so it knows
 * "Mission: Impossible" is an article while "Category:X" is not); the server
 * re-validates every move, so this only gates the UI.
 */
export function normalizeWikiHref(href: string): string | null {
  let value = href.trim();
  if (value === "") return null;

  // Explicit scheme (http:, mailto:, javascript:, …) or protocol-relative → external.
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("//")) return null;

  // Red link: the page doesn't exist.
  if (REDLINK.test(value)) return null;

  value = (value.split("#")[0] ?? "").split("?")[0] ?? "";
  if (value === "" || value.startsWith("#")) return null;
  if (value.startsWith("/w/")) return null; // /w/index.php etc.

  value = value
    .replace(/^\.\//, "")
    .replace(/^\/wiki\//, "")
    .replace(/^\//, "");
  if (value === "") return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    decoded = value;
  }

  const title = decoded.replace(/_/g, " ").trim();
  return title === "" ? null : title;
}

const REDLINK = /[?&](?:amp;)?redlink=1\b/;

/** Why a link that isn't a legal move can't be followed — told to the player. */
export type BlockedReason = "missing" | "external" | "notArticle";

/**
 * The reason to show when a player clicks a link that isn't a legal move, or
 * null when nothing should be said (in-page jumps such as footnotes [1]).
 */
export function blockedReason(href: string | null, className: string): BlockedReason | null {
  if (href === null) return null;
  const value = href.trim();
  if (value === "" || value.startsWith("#")) return null;
  if (/(?:^|\s)new(?:\s|$)/.test(className) || REDLINK.test(value)) return "missing";
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("//")) return "external";
  return "notArticle";
}
