import { type FetchLike, WikipediaClient, wikiTarget } from "@wikirace/wikipedia";
import type { Env } from "./env";

const CACHE_TTL_SECONDS = 3600;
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
  const cacheKey = `article:${language}:${pageId}`;

  const cached = await env.CACHE.get(cacheKey);
  if (cached !== null) {
    return new Response(cached, {
      headers: { "content-type": "application/json", "X-Cache": "HIT" },
    });
  }

  // Map the app code (e.g. zh-tw) → zh host + display variant; cache stays keyed
  // by the app code so traditional/simplified are cached separately.
  const client = new WikipediaClient({ ...wikiTarget(language), fetch: retryingFetch(upstream) });

  let result;
  try {
    result = await client.fetchRawById(pageId);
  } catch {
    return Response.json({ error: "upstream_error" }, { status: 503 });
  }

  if (result.kind === "not_found") {
    return Response.json({ error: "not_found" }, { status: 404 });
  }

  let article;
  let redirectedFrom: number | null = null;
  if (result.kind === "redirect") {
    let target;
    try {
      target = await client.getArticle(result.to);
    } catch {
      return Response.json({ error: "upstream_error" }, { status: 503 });
    }
    if (target.kind !== "article") {
      return Response.json({ error: "not_found" }, { status: 404 });
    }
    article = target.article;
    redirectedFrom = pageId;
  } else {
    article = result.article;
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
