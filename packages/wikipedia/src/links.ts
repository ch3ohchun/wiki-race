import { parse } from "node-html-parser";

/**
 * Decode an in-wiki anchor href to a page title, or null if it is not an
 * in-wiki page link at all (external, fragment-only, a red link to a page that
 * doesn't exist, or a MediaWiki script path such as /w/index.php?…). The title
 * may still be namespaced ("Category:Foo") — see {@link normalizeInternalTitle}.
 */
export function hrefToTitle(href: string): string | null {
  let value = href.trim();
  if (value === "") return null;

  // Reject explicit schemes (http:, https:, mailto:, javascript:, …) → external.
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("//")) return null;

  // Red links point at a page that doesn't exist: Parsoid writes
  // "./Foo?action=edit&redlink=1", the legacy parser "/w/index.php?title=Foo&…".
  if (/[?&](?:amp;)?redlink=1\b/.test(value)) return null;

  // Drop fragment and query.
  value = value.split("#")[0]!.split("?")[0]!;
  if (value === "" || value.startsWith("#")) return null;

  // Script paths (/w/index.php, /w/api.php, …) are not articles.
  if (value.startsWith("/w/")) return null;

  // Strip Parsoid "./" and MediaWiki "/wiki/" / leading-slash prefixes.
  value = value.replace(/^\.\//, "").replace(/^\/wiki\//, "").replace(/^\//, "");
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

/**
 * Normalize an anchor href to a main-namespace article title, or null if the
 * link is not a navigable in-wiki article (external, namespaced, fragment-only,
 * red link). Without namespace data any title containing ":" is treated as
 * namespaced (Category:, File:, Help:, …).
 */
export function normalizeInternalTitle(href: string): string | null {
  const title = hrefToTitle(href);
  // Namespaced links (Category:, File:, Help:, Talk:, …) are not main-namespace.
  if (title === null || title.includes(":")) return null;
  return title;
}

/** Ordered, de-duplicated titles of every in-wiki page link in the HTML. */
function collectTitles(html: string, toTitle: (href: string) => string | null): string[] {
  const root = parse(html, { comment: false });
  const titles: string[] = [];
  const seen = new Set<string>();
  for (const anchor of root.querySelectorAll("a")) {
    const href = anchor.getAttribute("href");
    if (href === undefined) continue;
    // class="new" marks a red link however its href is written.
    if (/(?:^|\s)new(?:\s|$)/.test(anchor.getAttribute("class") ?? "")) continue;
    const title = toTitle(href);
    if (title !== null && !seen.has(title)) {
      seen.add(title);
      titles.push(title);
    }
  }
  return titles;
}

/**
 * Extract the ordered, de-duplicated list of main-namespace article titles
 * linked from an article's HTML. Only these links are legal game moves.
 */
export function extractInternalLinks(html: string): string[] {
  return collectTitles(html, normalizeInternalTitle);
}

/** What MediaWiki reports about one link target (action=parse `prop=links`). */
export interface LinkInfo {
  ns: number;
  exists: boolean;
}

/**
 * Like {@link extractInternalLinks}, but with MediaWiki's own record of each
 * link (keyed by title, spaces not underscores), so the answer is exact:
 * - a link to a page that doesn't exist is dropped, whatever its markup;
 * - a main-namespace title that contains ":" ("Mission: Impossible") is kept;
 * - a ":" title is kept only if MediaWiki lists it in namespace 0 — File: and
 *   other media links are not in `prop=links` at all, so they stay out.
 */
export function extractArticleLinks(html: string, info: ReadonlyMap<string, LinkInfo>): string[] {
  return collectTitles(html, (href) => {
    const title = hrefToTitle(href);
    if (title === null) return null;
    const known = info.get(title);
    if (known !== undefined) return known.ns === 0 && known.exists ? title : null;
    return title.includes(":") ? null : title;
  });
}
