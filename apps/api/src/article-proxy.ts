import { type FetchLike, WikipediaClient, wikiTarget } from "@wikirace/wikipedia";
import type { Env } from "./env";
import { rateLimited } from "./rate-limit";

// 24h: article link-graphs change slowly, and a long TTL means the first visitor
// to a page warms it for everyone else all day (free-plan KV allows ~1k writes/day,
// so re-fetching the same hub repeatedly would be wasteful) — see warmPredictable.
const CACHE_TTL_SECONDS = 86_400;
const MAX_ATTEMPTS = 3;
/** Base backoff between upstream retries (ms); doubles each attempt. */
const RETRY_BASE_MS = 200;
/** Never wait longer than this on a Retry-After hint (ms). */
const RETRY_MAX_MS = 2_000;

/**
 * Wikipedia language codes the app serves. The URL regex only checks the shape
 * of the code, so without this list /api/article and /api/prefetch would act as
 * an open proxy to every Wikipedia edition.
 */
export const SUPPORTED_WIKI_LANGUAGES: ReadonlySet<string> = new Set([
  "en", "zh", "zh-tw", "zh-cn", "zh-hant", "zh-hans",
  "ja", "ko", "es", "fr", "de", "pt", "ru", "it", "vi", "id",
]);

export function isSupportedLanguage(language: string): boolean {
  return SUPPORTED_WIKI_LANGUAGES.has(language.toLowerCase());
}

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function backoffMs(attempt: number, retryAfter: string | null | undefined): number {
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, RETRY_MAX_MS);
  return Math.min(RETRY_BASE_MS * 2 ** (attempt - 1), RETRY_MAX_MS);
}

export interface ArticleResponseBody {
  pageId: number;
  revisionId: number;
  language: string;
  title: string;
  html: string;
  links: string[];
  redirectedFrom: number | null;
}

/** Wrap an upstream fetch with bounded retries on 429 / 5xx (PRD §6.5). */
export function retryingFetch(
  base: FetchLike,
  maxAttempts = MAX_ATTEMPTS,
  sleep: (ms: number) => Promise<void> = defaultSleep,
): FetchLike {
  return async (url, init) => {
    let last: Awaited<ReturnType<FetchLike>> | null = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const response = await base(url, init);
      if (response.status !== 429 && response.status < 500) return response;
      last = response;
      // Back off before retrying so a throttled upstream isn't hammered harder.
      if (attempt < maxAttempts) {
        const headers = (response as { headers?: { get?: (n: string) => string | null } }).headers;
        await sleep(backoffMs(attempt, headers?.get?.("retry-after")));
      }
    }
    // Retries exhausted — surface the last throttled/failed response.
    return last as Awaited<ReturnType<FetchLike>>;
  };
}

/**
 * KV key of a cached article. Shared with the room DO, which validates moves
 * against the cached page's `links`.
 * v3: every language now comes from action=parse with exact link metadata (red
 * links dropped, "Title: Subtitle" articles kept), so v2 lists are not reused.
 * v4: images limited to Wikimedia Commons (a wiki's own, often non-free,
 * uploads are dropped), so no cached v3 page shows them again.
 */
export function articleCacheKey(language: string, pageId: number): string {
  return `article:v4:${language}:${pageId}`;
}

/** Legal link titles from a cached article body, or null if it can't be read. */
export function linksFromCachedArticle(raw: string | null): string[] | null {
  if (raw === null) return null;
  try {
    const body = JSON.parse(raw) as { links?: unknown };
    return Array.isArray(body.links) && body.links.every((l) => typeof l === "string")
      ? (body.links as string[])
      : null;
  } catch {
    return null;
  }
}

export interface ArticleOptions {
  /** KV TTL for a freshly fetched article (default {@link CACHE_TTL_SECONDS}). */
  ttlSeconds?: number;
  /** Skip the cache read and fetch a fresh copy (the pre-warmer's refresh). */
  refresh?: boolean;
  /**
   * Asked only on a cache miss, before going to Wikipedia; `false` answers 429
   * instead. Public routes use it to cap how many upstream fetches one client
   * can cause (cached pages are always served).
   */
  beforeUpstream?: () => Promise<boolean>;
}

/** KV metadata stored with each cached article. */
export interface ArticleCacheMetadata {
  /** When the article was fetched from Wikipedia (epoch ms). */
  fetchedAt: number;
}

/**
 * Serve a sanitized article by page id: KV cache → Wikipedia (with retry).
 * Redirects are followed and reported via `redirectedFrom`.
 */
export async function handleArticle(
  env: Env,
  language: string,
  pageId: number,
  upstream: FetchLike,
  options: ArticleOptions = {},
): Promise<Response> {
  const cacheKey = articleCacheKey(language, pageId);

  // KV is only a cache: a read failure falls through to a live fetch.
  const cached = options.refresh === true ? null : await env.CACHE.get(cacheKey).catch(() => null);
  if (cached !== null) {
    return new Response(cached, {
      headers: { "content-type": "application/json", "X-Cache": "HIT" },
    });
  }
  if (options.beforeUpstream !== undefined && !(await options.beforeUpstream())) {
    return rateLimited();
  }

  // Map the app code (e.g. zh-tw) → zh host + display variant; cache stays keyed
  // by the app code so traditional/simplified are cached separately.
  const target = wikiTarget(language);
  const client = new WikipediaClient({ ...target, fetch: retryingFetch(upstream) });

  // One action=parse request for every language: it follows redirects, is
  // served from Wikipedia's parser cache, converts Chinese script variants, and
  // reports which links exist (see WikipediaClient.fetchParsedById).
  let article;
  try {
    const parsed = await client.fetchParsedById(pageId);
    if (parsed.kind !== "article") {
      return Response.json({ error: "not_found" }, { status: 404 });
    }
    article = parsed.article;
  } catch {
    return Response.json({ error: "upstream_error" }, { status: 503 });
  }
  const redirectedFrom = article.pageId !== pageId ? pageId : null;

  const body: ArticleResponseBody = {
    pageId: article.pageId,
    revisionId: article.revisionId,
    language: article.language,
    title: article.title,
    html: article.html,
    links: article.links,
    redirectedFrom,
  };
  const serialized = JSON.stringify(body);
  // A failed cache write (e.g. KV's 1 write/sec/key limit when many players open
  // the same page at once, or an exhausted quota) must not fail the request.
  try {
    const metadata: ArticleCacheMetadata = { fetchedAt: Date.now() };
    await env.CACHE.put(cacheKey, serialized, {
      expirationTtl: options.ttlSeconds ?? CACHE_TTL_SECONDS,
      metadata,
    });
  } catch {
    // serve uncached
  }

  return new Response(serialized, {
    headers: { "content-type": "application/json", "X-Cache": "MISS" },
  });
}
