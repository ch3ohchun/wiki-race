import { type WikipediaClient, normalizeTitle } from "@wikirace/wikipedia";
import type { Env } from "./env";
import { makeLiveClient } from "./live";

/**
 * KV-backed cache for title → page id resolution.
 *
 * Every game start, every prefetch and every move used to resolve a title with a
 * live Wikipedia round-trip (~150–1500 ms). Titles map to the same page for a
 * long time, so the answer is cached: once per title per 30 days instead of on
 * every request.
 *
 * Only FOUND ids are cached, keyed by the exact title sent upstream. A miss is
 * never cached: titles come from unauthenticated requests, and a negative
 * entry keyed by a normalized form (e.g. "Paris\t" → "Paris") or written after
 * an upstream error body would let anyone make a real article unplayable.
 */
const FOUND_TTL_SECONDS = 30 * 24 * 60 * 60;

/**
 * Control characters, BOM, zero-width space and direction marks never occur in
 * real titles. ZWNJ/ZWJ (U+200C/U+200D) are allowed: some scripts and emoji
 * sequences legitimately use them.
 */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const INVALID_TITLE = /[\u0000-\u001f\u007f\u200b\u200e\u200f\u2028-\u202e\ufeff]/;

function isPlausibleTitle(title: string): boolean {
  return title !== "" && title === title.trim() && !INVALID_TITLE.test(title);
}

function cacheKey(language: string, title: string): string {
  return `title:v2:${language.toLowerCase()}:${title}`;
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
    titles.filter(isPlausibleTitle).map(async (title) => {
      const raw = await env.CACHE.get(cacheKey(language, title)).catch(() => null);
      const id = raw === null ? NaN : Number(raw);
      if (Number.isInteger(id) && id > 0) out.set(normalizeTitle(title), id);
      else uncached.push(title);
    }),
  );

  if (uncached.length > 0) {
    const fresh = await client.resolveTitles(uncached);
    await Promise.all(
      uncached.map(async (title) => {
        const id = fresh.get(normalizeTitle(title));
        if (id === undefined) return; // missing/invalid/error: answer null, cache nothing
        out.set(normalizeTitle(title), id);
        try {
          await env.CACHE.put(cacheKey(language, title), String(id), {
            expirationTtl: FOUND_TTL_SECONDS,
          });
        } catch {
          // best-effort cache
        }
      }),
    );
  }
  return out;
}

/**
 * The cached page id for a title, without ever calling Wikipedia (null on a
 * miss or a KV error). For hot paths that have a slower fallback of their own.
 */
export async function peekTitleCached(
  env: Env,
  language: string,
  title: string,
): Promise<number | null> {
  if (!isPlausibleTitle(title)) return null;
  const raw = await env.CACHE.get(cacheKey(language, title)).catch(() => null);
  const id = raw === null ? NaN : Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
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
