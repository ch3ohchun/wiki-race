import type { FetchLike, WikipediaClient } from "@wikirace/wikipedia";
import { type ArticleCacheMetadata, articleCacheKey, handleArticle } from "./article-proxy";
import { poolFor } from "./content";
import type { Env } from "./env";
import { SUPPORTED_DAILY_LANGUAGES, makeLiveClient } from "./live";
import { resolveTitlesCached } from "./title-cache";

/**
 * Keep every Solo start article in the KV cache, so a new game opens on a page
 * that is already there instead of waiting on Wikipedia.
 *
 * The pool (~10k pages across all languages) is far too big for one cron run's
 * subrequest budget, so a `*\/10 * * * *` cron warms one slice per run and the
 * slices cover the whole pool once a day. Warmed pages get a 72 h TTL and are
 * re-fetched once older than 46 h, so a page is refreshed (one KV write) about
 * every other day and never expires between two passes.
 */
export const WARM_INTERVAL_MS = 10 * 60_000;
const WARM_CYCLE_MS = 24 * 60 * 60_000;
export const WARM_TTL_SECONDS = 72 * 60 * 60;
const REFRESH_AFTER_MS = 46 * 60 * 60_000;
/** Parallel Wikipedia fetches per run — polite to the upstream. */
const CONCURRENCY = 4;

export interface WarmItem {
  language: string;
  title: string;
}

/** Every (language, title) a Solo game can start on, in a fixed order. */
export function soloWarmList(languages: readonly string[] = SUPPORTED_DAILY_LANGUAGES): WarmItem[] {
  return languages.flatMap((language) => poolFor(language).map((title) => ({ language, title })));
}

/** The [start, end) slice of a `total`-item list that the run at `time` warms. */
export function warmSlice(total: number, time: number): [number, number] {
  const slices = WARM_CYCLE_MS / WARM_INTERVAL_MS;
  const per = Math.ceil(total / slices);
  const index = Math.floor(time / WARM_INTERVAL_MS) % slices;
  return [Math.min(total, index * per), Math.min(total, (index + 1) * per)];
}

export interface WarmResult {
  checked: number;
  fetched: number;
  failed: number;
}

/** Whether the cached copy of an article is missing or due for a refresh. */
async function needsFetch(env: Env, language: string, pageId: number, now: number): Promise<boolean> {
  try {
    const { value, metadata } = await env.CACHE.getWithMetadata<ArticleCacheMetadata>(
      articleCacheKey(language, pageId),
      "stream",
    );
    if (value === null) return true;
    await value.cancel(); // only the metadata is needed
    return metadata?.fetchedAt === undefined || now - metadata.fetchedAt > REFRESH_AFTER_MS;
  } catch {
    return true;
  }
}

/**
 * Warm the slice of `items` for the run scheduled at `time`. Best-effort: a
 * failure just leaves that page cold until a player opens it.
 */
export async function warmSoloSlice(
  env: Env,
  time: number,
  upstream: FetchLike,
  items: WarmItem[] = soloWarmList(),
  clientFor: (language: string) => WikipediaClient = makeLiveClient,
): Promise<WarmResult> {
  const [start, end] = warmSlice(items.length, time);
  const slice = items.slice(start, end);
  const result: WarmResult = { checked: 0, fetched: 0, failed: 0 };

  // Title → page id, one batched (and cached) lookup per language.
  const byLanguage = new Map<string, string[]>();
  for (const item of slice) {
    byLanguage.set(item.language, [...(byLanguage.get(item.language) ?? []), item.title]);
  }
  const jobs: Array<{ language: string; pageId: number }> = [];
  for (const [language, titles] of byLanguage) {
    try {
      const ids = await resolveTitlesCached(env, language, titles, clientFor(language));
      for (const pageId of new Set(ids.values())) jobs.push({ language, pageId });
    } catch {
      result.failed += titles.length;
    }
  }

  const now = Date.now();
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < jobs.length) {
      const job = jobs[next++]!;
      result.checked += 1;
      try {
        if (!(await needsFetch(env, job.language, job.pageId, now))) continue;
        const res = await handleArticle(env, job.language, job.pageId, upstream, {
          ttlSeconds: WARM_TTL_SECONDS,
          refresh: true,
        });
        if (res.ok) result.fetched += 1;
        else result.failed += 1;
      } catch {
        result.failed += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return result;
}
