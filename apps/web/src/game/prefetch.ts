import { PrefetchThrottled, prefetchArticle as apiPrefetch } from "../api/client";
import type { Article } from "./types";

/**
 * Best-effort article prefetcher. While the player reads the current article we
 * warm its legal links — both the server's KV cache and this in-memory cache —
 * so a click renders instantly (getPrefetched) instead of waiting on a live
 * Wikipedia fetch. Everything here is fire-and-forget and swallows errors.
 *
 * The queue runs at most MAX_CONCURRENT requests. `urgent` requests (a hovered
 * link — strong intent) jump the queue, and `cancelQueued()` drops everything
 * not yet started when the player moves on, so the next page's prefetches never
 * wait behind the previous page's.
 */
const resolved = new Map<string, Article>();
const inflight = new Map<string, Promise<void>>();

interface Job {
  key: string;
  run: () => void;
  /** Settle a job that was dropped before it started. */
  drop: () => void;
}

const queue: Job[] = [];
let active = 0;
const MAX_CONCURRENT = 4;
const MAX_CACHE = 300;
/** After a 429, stop prefetching for this long (the server's window is 60s). */
const THROTTLE_PAUSE_MS = 30_000;
let pausedUntil = 0;

// NUL can't appear in a language code or a title, so it is a safe separator.
const keyOf = (lang: string, title: string) => `${lang}\u0000${title}`;

function pump(): void {
  while (active < MAX_CONCURRENT && queue.length > 0) {
    const job = queue.shift();
    job?.run();
  }
}

/** Move an already-queued (not started) job to the front. */
function promote(key: string): void {
  const index = queue.findIndex((job) => job.key === key);
  if (index > 0) {
    const [job] = queue.splice(index, 1);
    if (job !== undefined) queue.unshift(job);
  }
}

/** Already-fetched article for this (lang, title), or null. Synchronous. */
export function getPrefetched(lang: string, title: string): Article | null {
  return resolved.get(keyOf(lang, title)) ?? null;
}

export interface PrefetchOptions {
  /** Put this request at the front of the queue (e.g. the player is hovering it). */
  urgent?: boolean;
  /** Page id of the article the link is on (the server only warms that page's links). */
  from?: number | undefined;
}

/**
 * Queue a prefetch for (lang, title). De-duplicated: a title already fetched or
 * in flight is a no-op (an urgent request for a queued title promotes it).
 * Returns a promise that resolves when the fetch settles or is dropped (mainly
 * for tests; callers can ignore it). `fetchFn` is injectable for tests.
 */
export function prefetch(
  lang: string,
  title: string,
  fetchFn?: typeof fetch,
  options: PrefetchOptions = {},
): Promise<void> {
  const k = keyOf(lang, title);
  if (resolved.has(k)) return Promise.resolve();
  // Rate-limited recently: prefetch is optional, so skip rather than add load.
  if (Date.now() < pausedUntil) return Promise.resolve();
  const existing = inflight.get(k);
  if (existing) {
    if (options.urgent === true) promote(k);
    return existing;
  }

  let done!: () => void;
  const p = new Promise<void>((r) => {
    done = r;
  });
  inflight.set(k, p);
  const job: Job = {
    key: k,
    run: () => {
      active += 1;
      void apiPrefetch(lang, title, fetchFn, options.from)
        .then((article) => {
          if (article) {
            resolved.set(k, article);
            if (resolved.size > MAX_CACHE) {
              const oldest = resolved.keys().next().value;
              if (oldest !== undefined) resolved.delete(oldest);
            }
          }
        })
        .catch((error: unknown) => {
          if (error instanceof PrefetchThrottled) {
            pausedUntil = Date.now() + THROTTLE_PAUSE_MS;
            cancelQueued();
          }
        })
        .finally(() => {
          active -= 1;
          inflight.delete(k);
          done();
          pump();
        });
    },
    drop: () => {
      inflight.delete(k);
      done();
    },
  };
  if (options.urgent === true) queue.unshift(job);
  else queue.push(job);
  pump();
  return p;
}

/**
 * Drop every prefetch that hasn't started yet — call when the player leaves the
 * page. Requests already in flight finish (their results stay cached).
 */
export function cancelQueued(): void {
  const dropped = queue.splice(0, queue.length);
  for (const job of dropped) job.drop();
}

/** Test helper: reset all prefetch state. */
export function _resetPrefetch(): void {
  pausedUntil = 0;
  resolved.clear();
  inflight.clear();
  queue.length = 0;
  active = 0;
}
