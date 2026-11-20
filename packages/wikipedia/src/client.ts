import { extractInternalLinks } from "./links";
import { sanitizeHtml } from "./sanitize";

/** Minimal HTTP response shape the client needs — satisfied by `fetch`'s Response. */
export interface WikiHttpResponse {
  status: number;
  ok: boolean;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type FetchLike = (url: string) => Promise<WikiHttpResponse>;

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

export interface WikipediaClientOptions {
  language: string;
  fetch: FetchLike;
}

export class WikipediaError extends Error {}

export function cacheKeyFor(language: string, pageId: number, revisionId: number): string {
  return `${language}:${pageId}:${revisionId}`;
}

export function normalizeTitle(title: string): string {
  return title.replace(/_/g, " ").trim();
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
  constructor(private readonly options: WikipediaClientOptions) {}

  private articleUrl(title: string): string {
    const encoded = encodeURIComponent(title.replace(/ /g, "_"));
    return `https://${this.options.language}.wikipedia.org/w/rest.php/v1/page/${encoded}/with_html`;
  }

  private articleUrlById(pageId: number): string {
    // Contract consumed by the mock. Production maps page ids via the Action API.
    return `https://${this.options.language}.wikipedia.org/w/rest.php/v1/page/by-id/${pageId}/with_html`;
  }

  private async fetchUrl(url: string, label: string): Promise<FetchResult> {
    const response = await this.options.fetch(url);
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

  /** Fetch a single page by numeric page id, without following redirects. */
  async fetchRawById(pageId: number): Promise<FetchResult> {
    return this.fetchUrl(this.articleUrlById(pageId), String(pageId));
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

  /** Fetch by page id, following redirects (which resolve to titles). */
  async getArticleById(pageId: number, maxRedirects = 3): Promise<FetchResult> {
    const first = await this.fetchRawById(pageId);
    if (first.kind !== "redirect") return first;
    return this.getArticle(first.to, maxRedirects - 1);
  }
}
