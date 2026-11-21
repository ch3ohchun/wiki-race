import { type FetchLike, WikipediaClient, wikiTarget } from "@wikirace/wikipedia";
import type { Env } from "./env";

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
 * Serve a sanitized article by page id: KV cache → Wikipedia (with retry).
 * Redirects are followed and reported via `redirectedFrom`.
 */
export async function handleArticle(
  env: Env,
  language: string,
  pageId: number,
  upstream: FetchLike,
): Promise<Response> {
  // v2: bumped when the fetch/conversion changed (zh variants now via action=parse)
  // so stale pre-conversion entries are not served.
  const cacheKey = `article:v2:${language}:${pageId}`;

  // KV is only a cache: a read failure falls through to a live fetch.
  const cached = await env.CACHE.get(cacheKey).catch(() => null);
  if (cached !== null) {
    return new Response(cached, {
      headers: { "content-type": "application/json", "X-Cache": "HIT" },
    });
  }

  // Map the app code (e.g. zh-tw) → zh host + display variant; cache stays keyed
  // by the app code so traditional/simplified are cached separately.
  const target = wikiTarget(language);
  const client = new WikipediaClient({ ...target, fetch: retryingFetch(upstream) });

  let article;
  let redirectedFrom: number | null = null;
  try {
    if (target.variant !== undefined) {
      // Chinese variants: action=parse converts the text + title reliably. Link
      // hrefs stay canonical, so the path shows e.g. Traditional while navigation
      // keeps working. (REST with_html Accept-Language conversion is flaky.)
      const parsed = await client.fetchParsedById(pageId);
      if (parsed.kind !== "article") {
        return Response.json({ error: "not_found" }, { status: 404 });
      }
      article = parsed.article;
      redirectedFrom = article.pageId !== pageId ? pageId : null;
    } else {
      const result = await client.fetchRawById(pageId);
      if (result.kind === "not_found") {
        return Response.json({ error: "not_found" }, { status: 404 });
      }
      if (result.kind === "redirect") {
        const t = await client.getArticle(result.to);
        if (t.kind !== "article") {
          return Response.json({ error: "not_found" }, { status: 404 });
        }
        article = t.article;
        redirectedFrom = pageId;
      } else {
        article = result.article;
      }
    }
  } catch {
    return Response.json({ error: "upstream_error" }, { status: 503 });
  }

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
    await env.CACHE.put(cacheKey, serialized, { expirationTtl: CACHE_TTL_SECONDS });
  } catch {
    // serve uncached
  }

  return new Response(serialized, {
    headers: { "content-type": "application/json", "X-Cache": "MISS" },
  });
}
