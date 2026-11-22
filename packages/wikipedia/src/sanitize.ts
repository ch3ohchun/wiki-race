import { type Node, NodeType, parse } from "node-html-parser";

/** Tags whose entire subtree is dropped — the main XSS and layout-leak vectors. */
const DANGEROUS_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "noscript",
  "template",
  "svg",
  "math",
  "form",
  "input",
  "textarea",
  "select",
  "option",
  "button",
  "link",
  "meta",
  "base",
  "title",
]);

/** Tags kept in output. Anything else is unwrapped (children kept, tag dropped). */
const ALLOWED_TAGS = new Set([
  "a", "p", "span", "div", "section", "article", "aside", "header", "footer", "nav",
  "b", "strong", "i", "em", "u", "s", "sub", "sup", "small", "mark", "abbr", "cite",
  "q", "code", "pre", "kbd", "samp", "var", "time", "br", "hr",
  "ul", "ol", "li", "dl", "dt", "dd",
  "h1", "h2", "h3", "h4", "h5", "h6", "blockquote",
  "table", "caption", "thead", "tbody", "tfoot", "tr", "td", "th", "col", "colgroup",
  "figure", "figcaption", "img", "details", "summary",
]);

const VOID_TAGS = new Set(["br", "hr", "img", "col"]);

const GLOBAL_ATTRS = new Set(["id", "class", "title", "lang", "dir"]);
const TAG_ATTRS: Record<string, readonly string[]> = {
  a: ["href", "rel"],
  img: ["src", "alt", "width", "height"],
  td: ["colspan", "rowspan", "scope"],
  th: ["colspan", "rowspan", "scope"],
  col: ["span"],
  colgroup: ["span"],
};

function escapeText(value: string): string {
  return value
    .replace(/&(?!(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttr(value: string): string {
  return escapeText(value).replace(/"/g, "&quot;");
}

/**
 * ASCII control characters (incl. tab/newline) and DEL. Browsers drop tabs and
 * newlines anywhere in a URL and control characters around it, so
 * "java\tscript:" or "\u0001javascript:" would still run as javascript:.
 */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const URL_CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

/**
 * Returns a safe URL, or null if it must be dropped.
 * Rejects javascript:/data:/vbscript:/file: schemes outright.
 */
function sanitizeUrl(raw: string, isImage: boolean): string | null {
  const url = raw.replace(URL_CONTROL_CHARS, "").trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) {
    // Has an explicit scheme — allow only http(s).
    if (/^https?:\/\//i.test(url)) return isImage ? (/^https:\/\//i.test(url) ? url : null) : url;
    return null;
  }
  // Scheme-relative or path/fragment/relative links are safe.
  if (/^(\/\/|\/|\.\/|#)/.test(url) || url.length > 0) return url;
  return null;
}

/**
 * Images we may show: files on Wikimedia Commons, which accepts only freely
 * licensed media, and rendered math. A wiki's own uploads (/wikipedia/en/…,
 * /wikipedia/zh/…) are often non-free — posters, logos, covers used on
 * Wikipedia under fair use — and that use doesn't extend to this game.
 */
function isFreeImage(src: string): boolean {
  const url = src.replace(URL_CONTROL_CHARS, "").trim();
  return (
    /^(?:https:)?\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/commons\//i.test(url) ||
    /^https:\/\/wikimedia\.org\/api\/rest_v1\/media\/math\//i.test(url)
  );
}

function buildAttributes(attributes: Record<string, string>, tag: string): string {
  const allowed = new Set<string>([...GLOBAL_ATTRS, ...(TAG_ATTRS[tag] ?? [])]);
  const parts: string[] = [];
  for (const [name, value] of Object.entries(attributes)) {
    const lower = name.toLowerCase();
    if (lower.startsWith("on")) continue; // defensive: event handlers
    if (!allowed.has(lower)) continue;
    if (lower === "href" || lower === "src") {
      const safe = sanitizeUrl(value, lower === "src");
      if (safe === null) continue;
      parts.push(`${lower}="${escapeAttr(safe)}"`);
    } else {
      parts.push(`${lower}="${escapeAttr(value)}"`);
    }
  }
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

function serialize(node: Node): string {
  if (node.nodeType === NodeType.TEXT_NODE) {
    return escapeText(node.rawText);
  }
  if (node.nodeType !== NodeType.ELEMENT_NODE) {
    return ""; // comments and anything else
  }
  // Element.
  const el = node as unknown as {
    rawTagName: string | null;
    attributes: Record<string, string>;
    childNodes: Node[];
  };
  const tag = (el.rawTagName ?? "").toLowerCase();
  if (!tag || DANGEROUS_TAGS.has(tag)) return "";
  if (tag === "img" && !isFreeImage(el.attributes.src ?? "")) return "";

  const inner = el.childNodes.map(serialize).join("");
  // A figure whose image was dropped goes too, caption and all.
  if (tag === "figure" && !inner.includes("<img")) return "";
  if (!ALLOWED_TAGS.has(tag)) return inner; // unwrap unknown tags, keep content

  const attrs = buildAttributes(el.attributes, tag);
  if (VOID_TAGS.has(tag)) return `<${tag}${attrs}>`;
  return `<${tag}${attrs}>${inner}</${tag}>`;
}

/**
 * Allowlist-based HTML sanitizer. Drops scripts/styles/iframes and their
 * content, strips event handlers and unsafe URL schemes, and keeps a safe
 * subset of article markup. Prevents XSS in externally-sourced Wikipedia HTML.
 */
export function sanitizeHtml(html: string): string {
  // The REST `with_html` payload starts with a `<!DOCTYPE html>` declaration,
  // which the parser surfaces as text and would render literally — drop it.
  const withoutDoctype = html.replace(/<!DOCTYPE[^>]*>/gi, "");
  const root = parse(withoutDoctype, { comment: false });
  return root.childNodes.map(serialize).join("");
}
