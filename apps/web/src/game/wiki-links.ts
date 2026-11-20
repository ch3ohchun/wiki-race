/**
 * Normalize an anchor href to a main-namespace article title, or null if the
 * link is not a navigable in-wiki article (external, namespaced, fragment-only).
 * Mirrors the server-side rule in @wikirace/wikipedia; the server re-validates
 * authoritatively, so this only gates the UI.
 */
export function normalizeWikiHref(href: string): string | null {
  let value = href.trim();
  if (value === "") return null;

  // Explicit scheme (http:, mailto:, javascript:, …) or protocol-relative → external.
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("//")) return null;

  value = (value.split("#")[0] ?? "").split("?")[0] ?? "";
  if (value === "" || value.startsWith("#")) return null;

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

  if (decoded.includes(":")) return null; // namespaced (Category:, File:, …)

  const title = decoded.replace(/_/g, " ").trim();
  return title === "" ? null : title;
}
