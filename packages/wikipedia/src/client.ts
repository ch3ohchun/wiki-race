import { type LinkInfo, extractArticleLinks, extractInternalLinks } from "./links";
import { sanitizeHtml } from "./sanitize";

/** Minimal HTTP response shape the client needs — satisfied by `fetch`'s Response. */
export interface WikiHttpResponse {
  status: number;
  ok: boolean;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

/** Request options the client attaches to upstream calls (e.g. the User-Agent). */
export interface WikiRequestInit {
  headers?: Record<string, string>;
}

export type FetchLike = (url: string, init?: WikiRequestInit) => Promise<WikiHttpResponse>;

/**
 * Descriptive User-Agent sent to the Wikimedia APIs. Their API etiquette
 * requires an identifying UA with a way to make contact; override per client
 * via {@link WikipediaClientOptions.userAgent}.
 * @see https://meta.wikimedia.org/wiki/User-Agent_policy
 */
export const DEFAULT_USER_AGENT = "WikiRace/1.0 (https://github.com/ch3ohchun/wiki-race)";

/** Shape of the MediaWiki REST `page/{title}/with_html` payload we consume. */
export interface RestPageResponse {
  id: number;
  title: string;
  latest: { id: number };
  html: string;
  redirect_target?: string | null;
}

export interface Article {
  pageId: number;
  revisionId: number;
  language: string;
  title: string;
  /** Sanitized, XSS-safe article HTML. */
  html: string;
  /** Ordered, de-duplicated main-namespace link titles (the only legal moves). */
  links: string[];
  /** Cache key: `${language}:${pageId}:${revisionId}` (PRD §6.5). */
  cacheKey: string;
}

export type FetchResult =
  | { kind: "article"; article: Article }
  | { kind: "redirect"; from: string; to: string }
  | { kind: "not_found"; title: string };

/** What a page id is on Wikipedia: an article (main namespace), another kind of page, or nothing. */
export type PageKind = "article" | "other" | "missing";

/** One title suggestion while a player types: an article, with the title it is displayed under. */
export interface TitleSuggestion {
  pageId: number;
  title: string;
}

export interface WikipediaClientOptions {
  language: string;
  fetch: FetchLike;
  /** Descriptive User-Agent for upstream requests (Wikimedia API policy). */
  userAgent?: string;
  /**
   * Language variant for script conversion of the *displayed* article (e.g.
   * "zh-tw"/"zh-cn"). Sent as Accept-Language on the article fetch only — link
   * resolution stays canonical so navigation is unaffected.
   */
  variant?: string;
}

/**
 * Map an app wiki-language code to a Wikipedia API host + display variant.
 * Chinese is always served from zh.wikipedia.org; the variant controls
 * traditional/simplified conversion of the rendered text.
 */
export function wikiTarget(code: string): { language: string; variant?: string } {
  const c = code.toLowerCase();
  if (c === "zh-tw" || c === "zh-hant") return { language: "zh", variant: "zh-tw" };
  if (c === "zh-cn" || c === "zh-hans") return { language: "zh", variant: "zh-cn" };
  if (c.startsWith("zh")) return { language: "zh" };
  return { language: c };
}

export class WikipediaError extends Error {}

/** MediaWiki Action API caps titles/pageids at 50 per query. */
const MAX_TITLES_PER_QUERY = 50;

function chunked<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export function cacheKeyFor(language: string, pageId: number, revisionId: number): string {
  return `${language}:${pageId}:${revisionId}`;
}

export function normalizeTitle(title: string): string {
  return title.replace(/_/g, " ").trim();
}

/** Plain text of a `displaytitle` HTML fragment (the variant-converted title). */
function stripTags(html: string): string {
  return normalizeTitle(html.replace(/<[^>]*>/g, ""));
}

/** A redirect_target may be a title or a REST path; take the final decoded segment. */
function redirectTargetTitle(target: string): string {
  const segment = target.split("/").filter((s) => s !== "").pop() ?? target;
  try {
    return normalizeTitle(decodeURIComponent(segment));
  } catch {
    return normalizeTitle(segment);
  }
}

export class WikipediaClient {
  private readonly userAgent: string;

  constructor(private readonly options: WikipediaClientOptions) {
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
  }

  /** Request init carrying the descriptive User-Agent for every upstream call. */
  private requestInit(): WikiRequestInit {
    // `Api-User-Agent` is the Action API's accepted alternative; sending both
    // satisfies the policy even if a runtime overrides the raw `User-Agent`.
    return { headers: { "User-Agent": this.userAgent, "Api-User-Agent": this.userAgent } };
  }

  /** Article-fetch init: adds Accept-Language for variant (script) conversion. */
  private restRequestInit(): WikiRequestInit {
    const init = this.requestInit();
    const variant = this.options.variant;
    if (variant !== undefined && init.headers !== undefined) {
      init.headers["Accept-Language"] = variant;
    }
    return init;
  }

  private articleUrl(title: string): string {
    const encoded = encodeURIComponent(title.replace(/ /g, "_"));
    return `https://${this.options.language}.wikipedia.org/w/rest.php/v1/page/${encoded}/with_html`;
  }

  private resolveIdsUrl(ids: number[]): string {
    return `https://${this.options.language}.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&pageids=${ids.join("|")}`;
  }

  /** Batch-resolve page ids → titles (MediaWiki Action API, chunked at 50). */
  async resolvePageIds(ids: number[]): Promise<Map<number, string>> {
    const map = new Map<number, string>();
    for (const chunk of chunked(ids, MAX_TITLES_PER_QUERY)) {
      const response = await this.options.fetch(this.resolveIdsUrl(chunk), this.requestInit());
      if (!response.ok) {
        throw new WikipediaError(`Page id resolution failed (${response.status})`);
      }
      const data = (await response.json()) as {
        query?: { pages?: Array<{ pageid?: number; title: string; missing?: boolean }> };
      };
      for (const page of data.query?.pages ?? []) {
        if (page.pageid !== undefined && page.missing !== true) {
          map.set(page.pageid, normalizeTitle(page.title));
        }
      }
    }
    return map;
  }

  /**
   * What each page id is: "article" (the main namespace), "other" (a user page,
   * talk page, draft, category, …) or "missing". A redirect id is reported as
   * the redirect page itself, so ask about the article a fetch landed on.
   */
  async pageKinds(ids: number[]): Promise<Map<number, PageKind>> {
    const map = new Map<number, PageKind>();
    for (const chunk of chunked(ids, MAX_TITLES_PER_QUERY)) {
      const response = await this.options.fetch(this.resolveIdsUrl(chunk), this.requestInit());
      if (!response.ok) {
        throw new WikipediaError(`Page id lookup failed (${response.status})`);
      }
      const data = (await response.json()) as {
        query?: { pages?: Array<{ pageid?: number; ns?: number; missing?: boolean }> };
      };
      for (const page of data.query?.pages ?? []) {
        if (page.pageid === undefined) continue;
        map.set(page.pageid, page.missing === true ? "missing" : (page.ns ?? 0) === 0 ? "article" : "other");
      }
    }
    for (const id of ids) {
      if (!map.has(id)) map.set(id, "missing");
    }
    return map;
  }

  private searchUrl(query: string, limit: number, how: "prefix" | "text"): string {
    const q = encodeURIComponent(query);
    const base =
      `https://${this.options.language}.wikipedia.org/w/api.php?action=query&format=json&formatversion=2` +
      "&redirects=1&prop=pageprops%7Cinfo&ppprop=disambiguation&inprop=varianttitles";
    return how === "prefix"
      ? `${base}&generator=prefixsearch&gpssearch=${q}&gpsnamespace=0&gpslimit=${limit}`
      : `${base}&generator=search&gsrsearch=${q}&gsrnamespace=0&gsrlimit=${limit}`;
  }

  /**
   * Articles for what a player is typing, in Wikipedia's own search order: the
   * titles that start that way, else (nothing does — a typo, the other Chinese
   * script) a full-text title search. Articles only, never a disambiguation
   * page, each under its display-variant title (e.g. traditional for zh-tw).
   */
  async searchArticles(query: string, limit = 8): Promise<TitleSuggestion[]> {
    const prefix = await this.runSearch(this.searchUrl(query, limit, "prefix"));
    if (prefix.length > 0) return prefix;
    return this.runSearch(this.searchUrl(query, limit, "text"));
  }

  private async runSearch(url: string): Promise<TitleSuggestion[]> {
    const response = await this.options.fetch(url, this.requestInit());
    if (!response.ok) {
      throw new WikipediaError(`Title search failed (${response.status})`);
    }
    const data = (await response.json()) as {
      query?: {
        pages?: Array<{
          pageid?: number;
          ns?: number;
          title: string;
          index?: number;
          missing?: boolean;
          pageprops?: Record<string, unknown>;
          varianttitles?: Record<string, string>;
        }>;
        redirects?: Array<{ from: string; to: string; index?: number }>;
      };
      error?: { code?: string };
    };
    if (data.error !== undefined) {
      throw new WikipediaError(`Title search error (${data.error.code ?? ""})`);
    }
    // A match through a redirect ("臺灣" → 台灣) ranks where the redirect matched.
    const viaRedirect = new Map<string, number>();
    for (const r of data.query?.redirects ?? []) {
      if (r.index === undefined) continue;
      const to = normalizeTitle(r.to);
      viaRedirect.set(to, Math.min(viaRedirect.get(to) ?? Number.POSITIVE_INFINITY, r.index));
    }
    const variant = this.options.variant;
    const seen = new Set<number>();
    return (data.query?.pages ?? [])
      .filter(
        (p) =>
          p.pageid !== undefined &&
          p.missing !== true &&
          (p.ns ?? 0) === 0 &&
          p.pageprops?.disambiguation === undefined,
      )
      .map((p) => ({
        pageId: p.pageid!,
        title: normalizeTitle((variant !== undefined ? p.varianttitles?.[variant] : undefined) ?? p.title),
        order: Math.min(
          p.index ?? Number.POSITIVE_INFINITY,
          viaRedirect.get(normalizeTitle(p.title)) ?? Number.POSITIVE_INFINITY,
        ),
      }))
      .sort((a, b) => a.order - b.order)
      .filter((s) => (seen.has(s.pageId) ? false : (seen.add(s.pageId), true)))
      .map(({ pageId, title }) => ({ pageId, title }));
  }

  private async fetchUrl(url: string, label: string): Promise<FetchResult> {
    const response = await this.options.fetch(url, this.restRequestInit());
    if (response.status === 404) {
      return { kind: "not_found", title: label };
    }
    if (!response.ok) {
      throw new WikipediaError(`Wikipedia request failed (${response.status}) for "${label}"`);
    }

    const data = (await response.json()) as RestPageResponse;
    if (data.redirect_target) {
      return { kind: "redirect", from: label, to: redirectTargetTitle(data.redirect_target) };
    }

    const article: Article = {
      pageId: data.id,
      revisionId: data.latest.id,
      language: this.options.language,
      title: data.title,
      html: sanitizeHtml(data.html),
      links: extractInternalLinks(data.html),
      cacheKey: cacheKeyFor(this.options.language, data.id, data.latest.id),
    };
    return { kind: "article", article };
  }

  /** Fetch a single page by title, without following redirects. */
  async fetchRaw(title: string): Promise<FetchResult> {
    return this.fetchUrl(this.articleUrl(title), title);
  }

  /**
   * Fetch a single page by numeric page id, without following redirects. The
   * REST API is title-based, so the id is resolved to a title via the Action API
   * first (Wikipedia has no by-id HTML endpoint).
   */
  async fetchRawById(pageId: number): Promise<FetchResult> {
    const titles = await this.resolvePageIds([pageId]);
    const title = titles.get(pageId);
    if (title === undefined) return { kind: "not_found", title: String(pageId) };
    return this.fetchRaw(title);
  }

  private parseByIdUrl(pageId: number): string {
    // The display variant converts the rendered text AND the displaytitle. Unlike
    // the REST `with_html` Accept-Language path, the `variant` param converts
    // deterministically (the REST edge cache doesn't reliably vary on language).
    const variant =
      this.options.variant !== undefined
        ? `&variant=${encodeURIComponent(this.options.variant)}`
        : "";
    return (
      `https://${this.options.language}.wikipedia.org/w/api.php?action=parse&pageid=${pageId}` +
      `&prop=${encodeURIComponent("text|revid|displaytitle|links")}` +
      `&format=json&formatversion=2&redirects=1&disableeditsection=1&disabletoc=1${variant}`
    );
  }

  /**
   * Fetch an article by page id via the Action API `parse` endpoint — one
   * request, served from Wikipedia's parser cache (the one its own readers
   * fill), with display variant conversion applied for Chinese. Redirects are
   * followed server-side (`redirects=1`). Link hrefs stay canonical, so
   * navigation is unaffected while the visible text (and title) are converted.
   *
   * `prop=links` reports every link's namespace and whether its page exists,
   * which makes the legal-move list exact: red links are dropped and
   * "Title: Subtitle" articles are kept.
   */
  async fetchParsedById(pageId: number): Promise<FetchResult> {
    const response = await this.options.fetch(this.parseByIdUrl(pageId), this.requestInit());
    if (response.status === 404) return { kind: "not_found", title: String(pageId) };
    if (!response.ok) {
      throw new WikipediaError(`Wikipedia parse failed (${response.status}) for id ${pageId}`);
    }
    const data = (await response.json()) as {
      parse?: {
        title: string;
        pageid: number;
        revid: number;
        text: string;
        displaytitle?: string;
        links?: Array<{ ns: number; title: string; exists?: boolean }>;
      };
      error?: { code?: string };
    };
    if (data.parse === undefined) {
      // A missing page is a clean "not found"; anything else (rate limit,
      // read-only, internal error) is an upstream failure the caller may retry.
      const code = data.error?.code ?? "";
      if (code === "" || code === "nosuchpageid" || code === "missingtitle") {
        return { kind: "not_found", title: String(pageId) };
      }
      throw new WikipediaError(`Wikipedia parse error (${code}) for id ${pageId}`);
    }
    const p = data.parse;
    const links = Array.isArray(p.links)
      ? extractArticleLinks(
          p.text,
          new Map<string, LinkInfo>(
            p.links.map((l) => [normalizeTitle(l.title), { ns: l.ns, exists: l.exists !== false }]),
          ),
        )
      : extractInternalLinks(p.text);
    const article: Article = {
      pageId: p.pageid,
      revisionId: p.revid,
      language: this.options.language,
      title: p.displaytitle !== undefined ? stripTags(p.displaytitle) : normalizeTitle(p.title),
      html: sanitizeHtml(p.text),
      links,
      cacheKey: cacheKeyFor(this.options.language, p.pageid, p.revid),
    };
    return { kind: "article", article };
  }

  /** Fetch a page, following redirects up to `maxRedirects` hops. */
  async getArticle(title: string, maxRedirects = 3): Promise<FetchResult> {
    let current = title;
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const result = await this.fetchRaw(current);
      if (result.kind !== "redirect") return result;
      current = result.to;
    }
    throw new WikipediaError(`Too many redirects starting from "${title}"`);
  }

  /**
   * Fetch by page id, following redirects. One `parse` request (see
   * {@link fetchParsedById}); the result never has kind "redirect".
   */
  async getArticleById(pageId: number): Promise<FetchResult> {
    return this.fetchParsedById(pageId);
  }

  private resolveUrl(titles: string[]): string {
    const joined = titles.map((t) => t.replace(/ /g, "_")).join("|");
    // redirects=1 resolves redirect titles (e.g. zh traditional→simplified) to
    // their canonical article, so start/target/link ids are always canonical.
    return `https://${this.options.language}.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&titles=${encodeURIComponent(joined)}`;
  }

  /**
   * Batch-resolve article titles → page ids (MediaWiki Action API). The API caps
   * a query at 50 titles, so large link lists are chunked across requests.
   */
  async resolveTitles(titles: string[]): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    for (const chunk of chunked(titles, MAX_TITLES_PER_QUERY)) {
      const response = await this.options.fetch(this.resolveUrl(chunk), this.requestInit());
      if (!response.ok) {
        throw new WikipediaError(`Title resolution failed (${response.status})`);
      }
      const data = (await response.json()) as {
        query?: {
          pages?: Array<{ pageid?: number; ns?: number; title: string; missing?: boolean }>;
          redirects?: Array<{ from: string; to: string }>;
          normalized?: Array<{ from: string; to: string }>;
        };
      };
      // Chain each requested title through normalization + redirects to the
      // canonical page title, then to its id. All keyed by normalizeTitle.
      const norm = new Map(
        (data.query?.normalized ?? []).map((n) => [normalizeTitle(n.from), normalizeTitle(n.to)]),
      );
      const redirect = new Map(
        (data.query?.redirects ?? []).map((r) => [normalizeTitle(r.from), normalizeTitle(r.to)]),
      );
      const titleToId = new Map<string, number>();
      for (const page of data.query?.pages ?? []) {
        // Only articles: a namespaced page (Category:, Help:, …) is never a move.
        if (page.pageid !== undefined && page.missing !== true && (page.ns ?? 0) === 0) {
          titleToId.set(normalizeTitle(page.title), page.pageid);
        }
      }
      for (const requested of chunk) {
        let key = normalizeTitle(requested);
        key = norm.get(key) ?? key;
        key = redirect.get(key) ?? key;
        const id = titleToId.get(key);
        if (id !== undefined) map.set(normalizeTitle(requested), id);
      }
    }
    return map;
  }

  /** The page ids of an article's legal main-namespace links (for live play). */
  async getArticleLinkIds(pageId: number): Promise<number[]> {
    const result = await this.getArticleById(pageId);
    if (result.kind !== "article") return [];
    const resolved = await this.resolveTitles(result.article.links);
    return result.article.links
      .map((title) => resolved.get(normalizeTitle(title)))
      .filter((id): id is number => id !== undefined);
  }
}
