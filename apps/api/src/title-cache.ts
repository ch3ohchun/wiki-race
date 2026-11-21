import { type WikipediaClient, normalizeTitle } from "@wikirace/wikipedia";
import type { Env } from "./env";
import { makeLiveClient } from "./live";

/**
 * KV-backed cache for title → page id resolution.
 *
 * Every game start, every prefetch and every move used to resolve a title with a
 * live Wikipedia round-trip (~150–1500 ms). Titles map to the same page for a
 * long time, so the answer is cached: once per title per 30 days instead of on
 * every request. A "0" value records a title that does not exist (cached for a
 * shorter time, in case the article is created).
 */
const FOUND_TTL_SECONDS = 30 * 24 * 60 * 60;
const MISSING_TTL_SECONDS = 24 * 60 * 60;

function cacheKey(language: string, title: string): string {
  return `title:v1:${language.toLowerCase()}:${normalizeTitle(title)}`;
}

/**
 * Resolve titles to page ids (keys are {@link normalizeTitle}d, like
 * WikipediaClient.resolveTitles). Cached titles cost one KV read; the rest are
 * resolved in a single upstream query and then cached. KV failures fall back to
 * the live answer — the cache never makes a request fail.
 */
export async function resolveTitlesCached(
  env: Env,
  language: string,
  titles: string[],
  client: WikipediaClient = makeLiveClient(language),
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const uncached: string[] = [];

  await Promise.all(
    titles.map(async (title) => {
      const raw = await env.CACHE.get(cacheKey(language, title)).catch(() => null);
      if (raw === null) {
        uncached.push(title);
        return;
      }
      const id = Number(raw);
      if (Number.isInteger(id) && id > 0) out.set(normalizeTitle(title), id);
      // "0" → known missing: leave it out of the map.
    }),
  );

  if (uncached.length > 0) {
    const fresh = await client.resolveTitles(uncached);
    await Promise.all(
      uncached.map(async (title) => {
        const id = fresh.get(normalizeTitle(title));
        if (id !== undefined) out.set(normalizeTitle(title), id);
        try {
          await env.CACHE.put(cacheKey(language, title), String(id ?? 0), {
            expirationTtl: id === undefined ? MISSING_TTL_SECONDS : FOUND_TTL_SECONDS,
          });
        } catch {
          // best-effort cache
        }
      }),
    );
  }
  return out;
}

/** Resolve one title (null if the article does not exist). */
export async function resolveTitleCached(
  env: Env,
  language: string,
  title: string,
  client?: WikipediaClient,
): Promise<number | null> {
  const map = await resolveTitlesCached(env, language, [title], client);
  return map.get(normalizeTitle(title)) ?? null;
}

/** Resolve a (start, target) pair; null if either is missing. */
export async function resolvePairCached(
  env: Env,
  language: string,
  startTitle: string,
  targetTitle: string,
  client?: WikipediaClient,
): Promise<{ startPageId: number; targetPageId: number } | null> {
  const map = await resolveTitlesCached(env, language, [startTitle, targetTitle], client);
  const startPageId = map.get(normalizeTitle(startTitle));
  const targetPageId = map.get(normalizeTitle(targetTitle));
  if (startPageId === undefined || targetPageId === undefined) return null;
  return { startPageId, targetPageId };
}
