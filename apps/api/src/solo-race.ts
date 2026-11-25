import {
  type FetchLike,
  type PageKind,
  type TitleSuggestion,
  type WikipediaClient,
  normalizeTitle,
} from "@wikirace/wikipedia";
import { type ArticleOptions, type ArticleResponseBody, articleCacheKey, handleArticle } from "./article-proxy";
import { pickTwoDistinct, poolFor } from "./content";
import type { Env } from "./env";
import { peekTitleCached, resolveTitlesCached } from "./title-cache";

/*
 * A Solo race the player names by its two pages: one they picked on the Solo
 * page (typed, or drawn with the dice), a boat on its sea, or a friend's
 * challenge link. Whatever the source, it is raced between two articles of one
 * language — never a user page, talk page or draft, whose text anyone could
 * have written — and two different ones once redirects are followed.
 */

/** The modes a Solo race is recorded under, by how it was chosen (`via` on the start request). */
export type SoloMode = "solo" | "pick" | "boat" | "challenge";

/**
 * The start request says how the race was chosen; its game is recorded under that
 * mode, so the owner's stats can tell the dice from a typed pick, a boat or a
 * friend's link (no `via`). The client says it, so it only ever labels stats.
 */
export function modeForVia(via: string | null): SoloMode {
  if (via === "dice") return "solo";
  if (via === "pick") return "pick";
  if (via === "boat") return "boat";
  return "challenge";
}

export interface RacePair {
  startPageId: number;
  targetPageId: number;
}

/** The two pages of a Solo race, loaded before its clock starts. */
export interface SoloRace extends RacePair {
  startTitle: string;
  targetTitle: string;
  startArticle: ArticleResponseBody | null;
  targetArticle: ArticleResponseBody | null;
}

/** Why a named race can't be raced: a broken link, a page that isn't an article, or Wikipedia not answering. */
export interface RaceRefusal {
  status: 400 | 404 | 503;
  error: "bad_challenge" | "race_page_missing" | "race_unavailable";
}

export interface UpstreamDeps {
  /** Fetch for article loads (the live one in the Worker; a mock in tests). */
  upstream: FetchLike;
  /** Asks Wikipedia what a page id is (the language's live client in the Worker). */
  client: WikipediaClient;
  /** May this request cause a Wikipedia call? (the upstream rate limit; cache hits never ask). */
  allowUpstream: () => Promise<boolean>;
}

type Loaded = { ok: true; article: ArticleResponseBody } | { ok: false; missing: boolean };

async function loadArticle(
  env: Env,
  language: string,
  pageId: number,
  upstream: FetchLike,
  options: ArticleOptions,
): Promise<Loaded> {
  try {
    const res = await handleArticle(env, language, pageId, upstream, options);
    if (res.ok) return { ok: true, article: (await res.json()) as ArticleResponseBody };
    return { ok: false, missing: res.status === 404 };
  } catch {
    return { ok: false, missing: false };
  }
}

/** 30 days, like a found title: a page id stays an article for a long time. */
const ARTICLE_KIND_TTL_SECONDS = 30 * 24 * 60 * 60;

export function articleKindKey(language: string, pageId: number): string {
  return `kind:v1:${language.toLowerCase()}:${pageId}`;
}

/**
 * Note pages known to be articles (e.g. resolved from pool titles, which only
 * ever resolve to articles), so a race on them needn't ask Wikipedia again.
 */
export async function rememberArticles(env: Env, language: string, pageIds: number[]): Promise<void> {
  await Promise.all(
    pageIds.map(async (id) => {
      const key = articleKindKey(language, id);
      try {
        if ((await env.CACHE.get(key)) === "article") return;
        await env.CACHE.put(key, "article", { expirationTtl: ARTICLE_KIND_TTL_SECONDS });
      } catch {
        // best-effort cache
      }
    }),
  );
}

/**
 * Whether every page is an article: "ok", "not_article", or "unknown" when
 * Wikipedia can't say right now. Only "is an article" is cached — a page's kind
 * can change under the same id (a draft moved into the encyclopedia keeps its
 * id), and a cached "no" would wrongly keep it out for a month.
 */
export async function articlesOnly(
  env: Env,
  language: string,
  pageIds: number[],
  deps: Pick<UpstreamDeps, "client" | "allowUpstream">,
): Promise<"ok" | "not_article" | "unknown"> {
  const unsure: number[] = [];
  await Promise.all(
    pageIds.map(async (id) => {
      const known = await env.CACHE.get(articleKindKey(language, id)).catch(() => null);
      if (known !== "article") unsure.push(id);
    }),
  );
  if (unsure.length === 0) return "ok";
  if (!(await deps.allowUpstream())) return "unknown";
  let kinds: Map<number, PageKind>;
  try {
    kinds = await deps.client.pageKinds(unsure);
  } catch {
    return "unknown";
  }
  if (unsure.some((id) => kinds.get(id) !== "article")) return "not_article";
  await rememberArticles(env, language, unsure);
  return "ok";
}

/**
 * Load a race named by its two pages, before its clock starts. Refused when a
 * page doesn't exist or isn't an article (404), when both are the same article
 * once redirects are followed (400), or when Wikipedia isn't answering (503).
 * Any page id can be asked for, so the Wikipedia fetches a client causes are
 * capped by `allowUpstream`; a cached page costs nothing.
 */
export async function loadNamedRace(
  env: Env,
  language: string,
  pair: RacePair,
  deps: UpstreamDeps,
): Promise<SoloRace | RaceRefusal> {
  const options: ArticleOptions = { beforeUpstream: deps.allowUpstream };
  const [start, target] = await Promise.all([
    loadArticle(env, language, pair.startPageId, deps.upstream, options),
    loadArticle(env, language, pair.targetPageId, deps.upstream, options),
  ]);
  if (!start.ok || !target.ok) {
    const missing = (!start.ok && start.missing) || (!target.ok && target.missing);
    return missing ? { status: 404, error: "race_page_missing" } : { status: 503, error: "race_unavailable" };
  }
  if (start.article.pageId === target.article.pageId) return { status: 400, error: "bad_challenge" };
  const kinds = await articlesOnly(env, language, [start.article.pageId, target.article.pageId], deps);
  if (kinds === "not_article") return { status: 404, error: "race_page_missing" };
  if (kinds === "unknown") return { status: 503, error: "race_unavailable" };
  return {
    startPageId: start.article.pageId,
    targetPageId: target.article.pageId,
    startTitle: start.article.title,
    targetTitle: target.article.title,
    startArticle: start.article,
    targetArticle: target.article,
  };
}

/** A page as the Solo page shows it: its id and the title the reader will see. */
export interface ShownPage {
  pageId: number;
  title: string;
}

/** The title the reader shows for a page: its cached article's (variant-converted), else `fallback`. */
async function shownTitle(env: Env, language: string, pageId: number, fallback: string): Promise<string> {
  const raw = await env.CACHE.get(articleCacheKey(language, pageId)).catch(() => null);
  if (raw === null) return fallback;
  try {
    const title = (JSON.parse(raw) as { title?: unknown }).title;
    return typeof title === "string" && title !== "" ? title : fallback;
  } catch {
    return fallback;
  }
}

export interface DrawDeps {
  rand: () => number;
  allowUpstream: () => Promise<boolean>;
  /** For titles the cache doesn't know yet (default: the language's live client). */
  client?: WikipediaClient;
}

/** Draws tried before giving up (a pool title can stop resolving, e.g. after a page move). */
const DRAW_TRIES = 3;

/**
 * The dice: `count` different articles of the language's curated pool (the
 * Solo start pool — well-known pages, all checked against Wikipedia), never
 * `not`. The pool is kept warm in the cache, so a draw normally asks Wikipedia
 * nothing; null when no draw could be resolved right now.
 */
export async function drawPoolPages(
  env: Env,
  language: string,
  count: 1 | 2,
  not: number | null,
  deps: DrawDeps,
): Promise<ShownPage[] | null> {
  const pool = poolFor(language);
  for (let attempt = 0; attempt < DRAW_TRIES; attempt += 1) {
    const titles =
      count === 2 ? pickTwoDistinct(pool, deps.rand) : [pool[Math.floor(deps.rand() * pool.length) % pool.length]!];
    let ids = await Promise.all(titles.map((title) => peekTitleCached(env, language, title)));
    if (ids.some((id) => id === null)) {
      if (!(await deps.allowUpstream())) return null;
      const resolved = await resolveTitlesCached(env, language, titles, deps.client).catch(
        () => new Map<string, number>(),
      );
      ids = titles.map((title) => resolved.get(normalizeTitle(title)) ?? null);
    }
    if (ids.some((id) => id === null)) continue;
    const pageIds = ids as number[];
    if ((not !== null && pageIds.includes(not)) || new Set(pageIds).size !== pageIds.length) continue;
    // Pool titles resolve to articles only, so a race on them needn't check again.
    await rememberArticles(env, language, pageIds);
    const shown = await Promise.all(pageIds.map((id, i) => shownTitle(env, language, id, titles[i]!)));
    return pageIds.map((pageId, i) => ({ pageId, title: shown[i]! }));
  }
  return null;
}

/** Longest query a player can search for (in characters). */
const MAX_QUERY_CHARS = 64;
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const INVALID_QUERY = /[\u0000-\u001f\u007f\u2028\u2029]/;

/** A search query as typed, tidied; null when there's nothing to search for or it can't be a title. */
export function searchQuery(raw: string | null): string | null {
  if (raw === null) return null;
  const query = raw.normalize("NFC").trim().replace(/\s+/g, " ");
  if (query === "" || [...query].length > MAX_QUERY_CHARS || INVALID_QUERY.test(query)) return null;
  return query;
}

/** A day: search results for the same letters barely change. */
const SEARCH_TTL_SECONDS = 24 * 60 * 60;
/** Suggestions shown under the field. */
const SEARCH_LIMIT = 8;

function searchCacheRequest(language: string, query: string): Request {
  return new Request(
    `https://search.wikirace.internal/${encodeURIComponent(language)}?q=${encodeURIComponent(query.toLowerCase())}`,
  );
}

/** The edge cache for search results, where the runtime has one (best-effort; tests may lack it). */
function edgeCache(): Cache | null {
  try {
    return typeof caches === "undefined" ? null : caches.default;
  } catch {
    return null;
  }
}

/**
 * Title suggestions for what a player types on the Solo page: articles only
 * (see WikipediaClient.searchArticles). Answers are kept in the edge cache for a
 * day, so the same letters typed again cost no Wikipedia call; "busy" when this
 * client may not cause one now, "failed" when Wikipedia didn't answer.
 */
export async function searchTitles(
  env: Env,
  language: string,
  query: string,
  deps: Pick<UpstreamDeps, "client" | "allowUpstream">,
): Promise<TitleSuggestion[] | "busy" | "failed"> {
  const cache = edgeCache();
  const key = searchCacheRequest(language, query);
  const hit = await cache?.match(key).catch(() => undefined);
  if (hit !== undefined) {
    try {
      return (await hit.json()) as TitleSuggestion[];
    } catch {
      // a broken entry: search again
    }
  }
  if (!(await deps.allowUpstream())) return "busy";
  let found: TitleSuggestion[];
  try {
    found = await deps.client.searchArticles(query, SEARCH_LIMIT);
  } catch {
    return "failed";
  }
  try {
    await cache?.put(
      key,
      new Response(JSON.stringify(found), {
        headers: { "content-type": "application/json", "Cache-Control": `max-age=${SEARCH_TTL_SECONDS}` },
      }),
    );
  } catch {
    // best-effort cache
  }
  return found;
}
