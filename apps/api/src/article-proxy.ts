import { type FetchLike, WikipediaClient, wikiTarget } from "@wikirace/wikipedia";
import type { Env } from "./env";

// 24h: article link-graphs change slowly, and a long TTL means the first visitor
// to a page warms it for everyone else all day (free-plan KV allows ~1k writes/day,
// so re-fetching the same hub repeatedly would be wasteful) — see warmPredictable.
const CACHE_TTL_SECONDS = 86_400;
const MAX_ATTEMPTS = 3;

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
export function retryingFetch(base: FetchLike, maxAttempts = MAX_ATTEMPTS): FetchLike {
  return async (url, init) => {
    let last: Awaited<ReturnType<FetchLike>> | null = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const response = await base(url, init);
      if (response.status !== 429 && response.status < 500) return response;
      last = response;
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

  const cached = await env.CACHE.get(cacheKey);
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
  await env.CACHE.put(cacheKey, serialized, { expirationTtl: CACHE_TTL_SECONDS });

  return new Response(serialized, {
    headers: { "content-type": "application/json", "X-Cache": "MISS" },
  });
}
