import { parse } from "node-html-parser";

/**
 * Normalize an anchor href to a main-namespace article title, or null if the
 * link is not a navigable in-wiki article (external, namespaced, fragment-only).
 */
export function normalizeInternalTitle(href: string): string | null {
  let value = href.trim();
  if (value === "") return null;

  // Reject explicit schemes (http:, https:, mailto:, javascript:, …) → external.
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("//")) return null;

  // Drop fragment and query.
  value = value.split("#")[0]!.split("?")[0]!;
  if (value === "" || value.startsWith("#")) return null;

  // Strip Parsoid "./" and MediaWiki "/wiki/" / leading-slash prefixes.
  value = value.replace(/^\.\//, "").replace(/^\/wiki\//, "").replace(/^\//, "");
  if (value === "") return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    decoded = value;
  }

  // Namespaced links (Category:, File:, Help:, Talk:, …) are not main-namespace.
  if (decoded.includes(":")) return null;

  const title = decoded.replace(/_/g, " ").trim();
  return title === "" ? null : title;
}

/**
 * Extract the ordered, de-duplicated list of main-namespace article titles
 * linked from an article's HTML. Only these links are legal game moves.
 */
export function extractInternalLinks(html: string): string[] {
  const root = parse(html, { comment: false });
  const titles: string[] = [];
  const seen = new Set<string>();
  for (const anchor of root.querySelectorAll("a")) {
    const href = anchor.getAttribute("href");
    if (href === undefined) continue;
    const title = normalizeInternalTitle(href);
    if (title !== null && !seen.has(title)) {
      seen.add(title);
      titles.push(title);
    }
  }
  return titles;
}
