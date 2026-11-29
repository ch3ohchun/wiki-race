import { type FetchLike, WikipediaClient, leadSummary, normalizeTitle } from "@wikirace/wikipedia";
import {
  type ArticleOptions,
  type ArticleResponseBody,
  articleCacheKey,
  handleArticle,
  isSupportedLanguage,
  linksFromCachedArticle,
  retryingFetch,
} from "./article-proxy";
import { renderChallengePage } from "./challenge-page";
import { getScheduledChallenge } from "./challenge-schedule";
import { publishDailyChallenge } from "./challenges";
import { pickTwoDistinct, poolFor } from "./content";
import { getDailyLeaderboard, getDailyPath, isChallengeEnded } from "./daily";
import {
  LIVE_RULESET_VERSION,
  SUPPORTED_DAILY_LANGUAGES,
  customKeyMatches,
  ensureCustomDaily,
  ensureDailyChallenge,
  makeLiveClient,
} from "./live";
import type { Env } from "./env";
import { findGhost } from "./ghost";
import { POLITICS_RULESET_VERSION, getPoliticsTarget } from "./politics";
import { getPuzzle } from "./puzzles";
import { allowRequest, rateLimited, routeLimit } from "./rate-limit";
import { ROOM_TTL_MS, createRoom, resolveRoomByInvite } from "./rooms";
import { playerOf } from "./owner";
import { handleOwnerStats } from "./owner-stats";
import { handleSetName } from "./profile";
import {
  handleDailyPercentile,
  handleDailyStanding,
  handlePairStanding,
  handlePoliticsPercentile,
  pageIdParam,
} from "./standings";
import {
  SESSION_COOKIE,
  buildSessionCookie,
  createGuestSession,
  parseCookies,
  resolveSession,
} from "./session";
import type { NavHints } from "./room-do";
import { type BoatRace, type Launcher, fleet, raceKey } from "./boats";
import {
  type RacePair,
  type SoloRace,
  type UpstreamDeps,
  drawPoolPages,
  loadNamedRace,
  modeForVia,
  searchQuery,
  searchTitles,
} from "./solo-race";
import { peekTitleCached, resolvePairCached, resolveTitleCached } from "./title-cache";
import { warmSoloSlice } from "./warm";

export { RoomDO } from "./room-do";
export { MatchmakerDO } from "./matchmaker-do";

function matchmakerStub(env: Env) {
  return env.MATCHMAKER.get(env.MATCHMAKER.idFromName("global"));
}

/** A query-string wiki language, or null when it isn't one the app serves. */
function langParam(url: URL): string | null {
  const language = (url.searchParams.get("lang") ?? "en").toLowerCase();
  return isSupportedLanguage(language) ? language : null;
}

function unsupportedLanguage(): Response {
  return Response.json({ error: "unsupported_language" }, { status: 400 });
}

/**
 * The article body for a page via the shared article cache, or null on any
 * failure. Used to bundle the first article into a game-start response so the
 * client doesn't need another round-trip before it can render.
 */
async function articleOrNull(
  env: Env,
  language: string,
  pageId: number,
  options: ArticleOptions = {},
): Promise<ArticleResponseBody | null> {
  try {
    const res = await handleArticle(env, language, pageId, (u, init) => fetch(u, init), options);
    return res.ok ? ((await res.json()) as ArticleResponseBody) : null;
  } catch {
    return null;
  }
}

/**
 * What the target is about — its article's opening sentence — shown to the
 * player under the target while they race. Null if the article isn't loaded.
 */
function summaryOf(article: ArticleResponseBody | null): string | null {
  if (article === null) return null;
  try {
    return leadSummary(article.html);
  } catch {
    return null;
  }
}

async function relay(stub: DurableObjectStub, path: string, payload: unknown): Promise<Response> {
  const res = await stub.fetch(
    new Request(`https://mm${path}`, { method: "POST", body: JSON.stringify(payload) }),
  );
  return new Response(await res.text(), {
    status: res.status,
    headers: { "content-type": "application/json" },
  });
}

/** POST /api/match/join?lang — enter the public matchmaking queue. */
async function handleMatchJoin(request: Request, env: Env): Promise<Response> {
  const user = await resolveSession(env, request, Date.now());
  if (user === null) {
    return Response.json({ error: "unauthenticated" }, { status: 401 });
  }
  const language = langParam(new URL(request.url));
  if (language === null) return unsupportedLanguage();
  return relay(matchmakerStub(env), "/join", {
    language,
    userId: user.id,
    displayName: user.displayName,
  });
}

/** POST /api/match/poll — check queue status for a ticket. */
async function handleMatchPoll(request: Request, env: Env): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as { ticket?: string };
  return relay(matchmakerStub(env), "/poll", { ticket: body.ticket ?? "" });
}

/**
 * Warm the highest-overlap pages into the KV article cache: today's Daily
 * start + target, and the Politics target, for every supported language. These
 * are hit by every Daily/Politics player, so warming them (a handful of KV
 * writes) is the best cache spend on the free plan. Random Solo/Quick starts are
 * left to per-session prefetch. Best-effort — failures are ignored.
 */
async function warmPredictable(env: Env, date: string): Promise<void> {
  const upstream = (u: string, init?: Parameters<typeof fetch>[1]) => fetch(u, init);
  for (const lang of SUPPORTED_DAILY_LANGUAGES) {
    try {
      const daily = await ensureDailyChallenge(env, date, lang);
      if (daily !== null) {
        await handleArticle(env, lang, daily.startPageId, upstream);
        await handleArticle(env, lang, daily.targetPageId, upstream);
      }
      // Custom Daily: publish+pick the day's random start now (at cron time), so
      // the choice is made once and every player shares it, and warm its start.
      const custom = await ensureCustomDaily(env, date, lang);
      if (custom !== null) {
        await handleArticle(env, lang, custom.startPageId, upstream);
      }
      const politicsTarget = getPoliticsTarget(lang);
      if (politicsTarget !== null) {
        const id = await resolveTitleCached(env, lang, politicsTarget);
        if (id !== null) await handleArticle(env, lang, id, upstream);
      }
    } catch {
      // best-effort; a cold page just stays cold until first play
    }
  }
}

/** POST /api/match/cancel — leave the queue. */
async function handleMatchCancel(request: Request, env: Env): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as { ticket?: string };
  return relay(matchmakerStub(env), "/cancel", { ticket: body.ticket ?? "" });
}

/** wrangler.toml cron for the Solo pool warmer; its period must match warm.ts WARM_INTERVAL_MS. */
const SOLO_WARM_CRON = "*/10 * * * *";

const ROOM_CONNECT =
  /^\/rooms\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/connect$/i;
const ARTICLE = /^\/api\/article\/([a-z-]{2,20})\/(\d+)$/i;
const PREFETCH = /^\/api\/prefetch\/([a-z-]{2,20})\/(.+)$/i;
const SOLO_NAVIGATE = /^\/api\/solo\/([0-9a-f-]{36})\/navigate$/i;
const CHALLENGE_PAGE = /^\/c\/(\d{4}-\d{2}-\d{2})$/;
const STATS_PAGE = /^\/stats\/([A-Za-z0-9_-]{1,128})$/;

/**
 * GET /api/session — "ensure a session". No cookie → create a new guest
 * (200 + Set-Cookie). Cookie present but invalid/expired → 401. Valid → the user.
 */
async function handleSession(request: Request, env: Env): Promise<Response> {
  const now = Date.now();
  const token = parseCookies(request.headers.get("Cookie"))[SESSION_COOKIE];

  if (token === undefined || token === "") {
    // Only guest creation writes to D1, so only it is rate limited.
    if (!(await allowRequest(env, request, "normal", "guest"))) return rateLimited();
    const guest = await createGuestSession(env, now);
    return Response.json({ user: guest.user }, { headers: { "Set-Cookie": guest.setCookie } });
  }

  const user = await resolveSession(env, request, now);
  if (user === null) {
    // Not silently turned into a new guest — but clear the dead cookie, so the
    // client's retry gets a fresh session instead of being stuck on 401 forever.
    return Response.json(
      { error: "invalid_session" },
      { status: 401, headers: { "Set-Cookie": buildSessionCookie("", 0) } },
    );
  }
  return Response.json({ user });
}

/** POST /api/rooms — host creates a private room for a chosen puzzle. */
async function handleCreateRoom(request: Request, env: Env): Promise<Response> {
  const now = Date.now();
  const host = await resolveSession(env, request, now);
  const body = (await request.json().catch(() => ({}))) as { puzzleId?: string };
  const puzzle = getPuzzle(body.puzzleId ?? "demo-en");
  if (puzzle === null) {
    return Response.json({ error: "unknown_puzzle" }, { status: 400 });
  }

  const room = await createRoom(env, now, host?.id ?? null);

  // Initialize the authoritative room DO with the invite hash + challenge.
  const stub = env.ROOM.get(env.ROOM.idFromName(room.roomId));
  await stub.fetch(
    new Request(`https://room/${room.roomId}/init`, {
      method: "POST",
      body: JSON.stringify({
        inviteCodeHash: room.inviteCodeHash,
        hostUserId: host?.id ?? null,
        roomType: "friend",
        expiresAt: now + ROOM_TTL_MS,
        challenge: puzzle,
      }),
    }),
  );

  return Response.json({ roomId: room.roomId, inviteCode: room.inviteCode });
}

async function challengeByDate(
  env: Env,
  date: string,
  kind = "daily",
): Promise<{ id: string; challengeDate: string } | null> {
  const row = await env.DB.prepare(
    "SELECT id, challenge_date FROM challenges WHERE challenge_date = ? AND kind = ? AND status = 'published'",
  )
    .bind(date, kind)
    .first<{ id: string; challenge_date: string }>();
  return row === null ? null : { id: row.id, challengeDate: row.challenge_date };
}

/** GET /api/{daily,custom}/leaderboard — per-language ranking (no paths). */
async function handleDailyLeaderboard(request: Request, env: Env, kind = "daily"): Promise<Response> {
  const url = new URL(request.url);
  const date = url.searchParams.get("date") ?? new Date().toISOString().slice(0, 10);
  const language = url.searchParams.get("lang") ?? "en";
  const challenge = await challengeByDate(env, date, kind);
  if (challenge === null) {
    return Response.json({ date, language, ended: false, entries: [] });
  }
  const entries = await getDailyLeaderboard(env, challenge.id, language);
  return Response.json({
    date,
    language,
    ended: isChallengeEnded(challenge.challengeDate, Date.now()),
    entries,
  });
}

/** GET /api/{daily,custom}/path — a player's path, only after the challenge ends. */
async function handleDailyPath(request: Request, env: Env, kind = "daily"): Promise<Response> {
  const url = new URL(request.url);
  const date = url.searchParams.get("date") ?? new Date().toISOString().slice(0, 10);
  const language = url.searchParams.get("lang") ?? "en";
  const userId = url.searchParams.get("userId");
  if (userId === null) {
    return Response.json({ error: "missing_user" }, { status: 400 });
  }
  const challenge = await challengeByDate(env, date, kind);
  if (challenge === null) {
    return Response.json({ available: false }, { status: 404 });
  }
  const path = await getDailyPath(env, challenge.id, language, userId, Date.now());
  if (path === null) {
    return Response.json({ available: false }, { status: 403 });
  }
  return Response.json({ available: true, path });
}

/** POST /api/politics/start?lang&start — fixed Politics target, player-chosen start. */
async function handlePoliticsStart(request: Request, env: Env): Promise<Response> {
  const user = await resolveSession(env, request, Date.now());
  if (user === null) {
    return Response.json({ error: "unauthenticated" }, { status: 401 });
  }
  const url = new URL(request.url);
  const language = langParam(url);
  if (language === null) return unsupportedLanguage();
  const targetTitle = getPoliticsTarget(language);
  if (targetTitle === null) {
    return Response.json({ error: "unsupported_language", language }, { status: 404 });
  }

  // Free start: an explicit ?start page id, else a random real article from the pool.
  // Start + target resolve together (cached), not one live lookup after another.
  const startTitle = poolFor(language)[Math.floor(Math.random() * poolFor(language).length)]!;
  const explicitStart = pageIdParam(url.searchParams.get("start"));
  // Only a drawn start is ranked: a chosen one could be a page next to Politics.
  const chosenStart = explicitStart !== null;
  const [startPageId, targetPageId] = await Promise.all([
    chosenStart ? Promise.resolve(explicitStart) : resolveTitleCached(env, language, startTitle),
    resolveTitleCached(env, language, targetTitle),
  ]);
  if (startPageId === null) {
    return Response.json({ error: "start_unavailable", language }, { status: 503 });
  }
  // Fixed target = the language's Politics article; a missing one disables the mode.
  if (targetPageId === null) {
    return Response.json({ error: "politics_unavailable", language }, { status: 404 });
  }

  // Load what the player will see first, then start the room: its clock is the
  // official time, so it must not run while the server is still loading pages.
  const [startArticle, targetArticle] = await Promise.all([
    articleOrNull(env, language, startPageId),
    articleOrNull(env, language, targetPageId), // for its summary
  ]);
  const roomId = crypto.randomUUID();
  const stub = env.ROOM.get(env.ROOM.idFromName(roomId));
  const res = await stub.fetch(
    new Request(`https://room/${roomId}/live/start`, {
      method: "POST",
      body: JSON.stringify({
        userId: user.id,
        displayName: user.displayName,
        challenge: {
          challengeId: null,
          startPageId,
          targetPageId,
          wikiLanguage: language,
          rulesetVersion: POLITICS_RULESET_VERSION,
          mode: "politics",
          ranked: !chosenStart,
        },
      }),
    }),
  );
  const data = (await res.json()) as Record<string, unknown>;
  return Response.json({
    roomId,
    mode: "politics",
    targetTitle,
    ...data,
    startArticle,
    targetSummary: summaryOf(targetArticle),
  });
}

/** POST /api/daily/start — start a live solo-style match on today's challenge. */
async function handleDailyStart(request: Request, env: Env): Promise<Response> {
  const user = await resolveSession(env, request, Date.now());
  if (user === null) {
    return Response.json({ error: "unauthenticated" }, { status: 401 });
  }
  const language = langParam(new URL(request.url));
  if (language === null) return unsupportedLanguage();
  const date = new Date().toISOString().slice(0, 10);
  const challenge = await ensureDailyChallenge(env, date, language);
  if (challenge === null) {
    return Response.json({ error: "unavailable", date, language }, { status: 404 });
  }

  // Load what the player will see first, then start the room: its clock is the
  // official time, so it must not run while the server is still loading pages.
  // Both are bundled (the target for its title and summary; both pre-warmed by
  // the cron), so the client can render at once.
  const [startArticle, targetArticle] = await Promise.all([
    articleOrNull(env, language, challenge.startPageId),
    articleOrNull(env, language, challenge.targetPageId),
  ]);
  const roomId = crypto.randomUUID();
  const stub = env.ROOM.get(env.ROOM.idFromName(roomId));
  const res = await stub.fetch(
    new Request(`https://room/${roomId}/live/start`, {
      method: "POST",
      body: JSON.stringify({
        userId: user.id,
        displayName: user.displayName,
        challenge: { ...challenge, mode: "daily" },
      }),
    }),
  );
  const data = (await res.json()) as Record<string, unknown>;
  return Response.json({
    roomId,
    ...data,
    startArticle,
    ...(targetArticle !== null ? { targetTitle: targetArticle.title } : {}),
    targetSummary: summaryOf(targetArticle),
  });
}

/**
 * POST /api/custom/start?key=… — start the Custom Daily ("每日客製"): a server-picked
 * random start (shared by everyone that day) raced to the language's Politics
 * article. Shares the Daily's leaderboard/percentile plumbing (keyed by the
 * custom challenge id), so first-finish ranks just like the Daily.
 *
 * The mode is unlisted (no Home card): only a request carrying the owner's key
 * may start it, so the owner controls who gets the link. A wrong/absent key gets
 * a plain 404 — the endpoint doesn't advertise that it exists.
 */
async function handleCustomDailyStart(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (!customKeyMatches(env, url.searchParams.get("key"))) {
    return new Response("Not Found", { status: 404 });
  }
  const user = await resolveSession(env, request, Date.now());
  if (user === null) {
    return Response.json({ error: "unauthenticated" }, { status: 401 });
  }
  const language = langParam(url);
  if (language === null) return unsupportedLanguage();
  const date = new Date().toISOString().slice(0, 10);
  const challenge = await ensureCustomDaily(env, date, language);
  if (challenge === null) {
    return Response.json({ error: "unavailable", date, language }, { status: 404 });
  }

  // Load what the player will see first, then start the room: its clock is the
  // official time, so it must not run while the server is still loading pages.
  const [startArticle, targetArticle] = await Promise.all([
    articleOrNull(env, language, challenge.startPageId),
    articleOrNull(env, language, challenge.targetPageId),
  ]);
  const roomId = crypto.randomUUID();
  const stub = env.ROOM.get(env.ROOM.idFromName(roomId));
  const res = await stub.fetch(
    new Request(`https://room/${roomId}/live/start`, {
      method: "POST",
      body: JSON.stringify({
        userId: user.id,
        displayName: user.displayName,
        challenge: { ...challenge, mode: "custom" },
      }),
    }),
  );
  const data = (await res.json()) as Record<string, unknown>;
  return Response.json({
    roomId,
    ...data,
    startArticle,
    ...(targetArticle !== null ? { targetTitle: targetArticle.title } : {}),
    targetSummary: summaryOf(targetArticle),
  });
}

/** POST /api/solo — start a single-player match (no WebSocket opponent). */
async function handleSoloStart(request: Request, env: Env): Promise<Response> {
  const user = await resolveSession(env, request, Date.now());
  if (user === null) {
    return Response.json({ error: "unauthenticated" }, { status: 401 });
  }
  const body = (await request.json().catch(() => ({}))) as { puzzleId?: string };
  const puzzle = getPuzzle(body.puzzleId ?? "demo-en");
  if (puzzle === null) {
    return Response.json({ error: "unknown_puzzle" }, { status: 400 });
  }

  const roomId = crypto.randomUUID();
  const stub = env.ROOM.get(env.ROOM.idFromName(roomId));
  const res = await stub.fetch(
    new Request(`https://room/${roomId}/solo/start`, {
      method: "POST",
      body: JSON.stringify({ userId: user.id, displayName: user.displayName, challenge: puzzle }),
    }),
  );
  const data = (await res.json()) as Record<string, unknown>;
  return Response.json({ roomId, ...data });
}

/** A race named by its two pages (`?from&to`, two page ids), "invalid", or null when there is none. */
function linkedPair(url: URL): RacePair | "invalid" | null {
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (from === null && to === null) return null;
  const startPageId = pageIdParam(from);
  const targetPageId = pageIdParam(to);
  if (startPageId === null || targetPageId === null || startPageId === targetPageId) return "invalid";
  return { startPageId, targetPageId };
}

/** Two random real articles from the Solo pool, which the cron keeps in the article cache. */
async function randomRace(env: Env, language: string): Promise<SoloRace | Response> {
  const [startTitle, targetTitle] = pickTwoDistinct(poolFor(language), Math.random);
  const pair = await resolvePairCached(env, language, startTitle, targetTitle);
  if (pair === null) {
    return Response.json({ error: "content_unavailable", language }, { status: 503 });
  }
  const [startArticle, targetArticle] = await Promise.all([
    articleOrNull(env, language, pair.startPageId),
    articleOrNull(env, language, pair.targetPageId),
  ]);
  return { ...pair, startTitle, targetTitle, startArticle, targetArticle };
}

/**
 * What a request may make the server ask Wikipedia: the live fetch and client,
 * capped by the client's upstream budget (cache misses only — see rate-limit.ts).
 */
function upstreamFor(env: Env, request: Request, language: string): UpstreamDeps {
  return {
    upstream: (u, init) => fetch(u, init),
    client: makeLiveClient(language),
    allowUpstream: () => allowRequest(env, request, "upstream", "miss"),
  };
}

/**
 * The race a player named by its two pages — picked on the Solo page, a boat,
 * or a friend's challenge link: the same two articles (see solo-race.ts).
 */
async function namedRace(env: Env, request: Request, language: string, pair: RacePair): Promise<SoloRace | Response> {
  const race = await loadNamedRace(env, language, pair, upstreamFor(env, request, language));
  if ("error" in race) return Response.json({ error: race.error, language }, { status: race.status });
  return race;
}

/**
 * POST /api/solo/live?lang[&from&to&via] — start a single-player live match: on
 * two random real articles, or on the two pages the request names (page ids),
 * so a friend can race the very race the player shared. `via` says how they
 * were chosen on the Solo page (dice / pick / boat; none: a challenge link),
 * which is the mode the game is recorded under, for the owner's stats.
 */
async function handleSoloLiveStart(request: Request, env: Env): Promise<Response> {
  const user = await resolveSession(env, request, Date.now());
  if (user === null) {
    return Response.json({ error: "unauthenticated" }, { status: 401 });
  }
  const url = new URL(request.url);
  const language = langParam(url);
  if (language === null) return unsupportedLanguage();
  const linked = linkedPair(url);
  if (linked === "invalid") {
    return Response.json({ error: "bad_challenge" }, { status: 400 });
  }

  // Load what the player will see first, then start the room: its clock is the
  // official time, so it must not run while the server is still loading pages.
  const race = linked === null ? await randomRace(env, language) : await namedRace(env, request, language, linked);
  if (race instanceof Response) return race;
  const mode = linked === null ? "solo" : modeForVia(url.searchParams.get("via"));
  const roomId = crypto.randomUUID();
  const stub = env.ROOM.get(env.ROOM.idFromName(roomId));
  const res = await stub.fetch(
    new Request(`https://room/${roomId}/live/start`, {
      method: "POST",
      body: JSON.stringify({
        userId: user.id,
        displayName: user.displayName,
        challenge: {
          challengeId: null,
          startPageId: race.startPageId,
          targetPageId: race.targetPageId,
          wikiLanguage: language,
          rulesetVersion: LIVE_RULESET_VERSION,
          mode,
        },
      }),
    }),
  );
  const data = (await res.json()) as Record<string, unknown>;
  return Response.json({
    roomId,
    mode,
    startTitle: race.startTitle,
    targetTitle: race.targetTitle,
    ...data,
    startArticle: race.startArticle,
    targetSummary: summaryOf(race.targetArticle),
  });
}

/** GET /api/solo/draw?lang&n=1|2[&not] — the Solo page's dice: pages of the curated pool (see drawPoolPages). */
async function handleSoloDraw(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const language = langParam(url);
  if (language === null) return unsupportedLanguage();
  const count = url.searchParams.get("n") === "1" ? 1 : 2;
  const pages = await drawPoolPages(env, language, count, pageIdParam(url.searchParams.get("not")), {
    rand: Math.random,
    allowUpstream: () => allowRequest(env, request, "upstream", "miss"),
  });
  if (pages === null) return Response.json({ error: "draw_unavailable", language }, { status: 503 });
  return Response.json({ pages });
}

/** GET /api/solo/search?lang&q — title suggestions for the Solo page's fields: articles only. */
async function handleSoloSearch(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const language = langParam(url);
  if (language === null) return unsupportedLanguage();
  const query = searchQuery(url.searchParams.get("q"));
  if (query === null) return Response.json({ error: "bad_query" }, { status: 400 });
  const found = await searchTitles(env, language, query, upstreamFor(env, request, language));
  if (found === "busy") return rateLimited();
  if (found === "failed") return Response.json({ error: "search_unavailable" }, { status: 503 });
  return Response.json({ results: found });
}

/** New boats for a language's sea: races of the curated pool, drawn like the dice. */
function poolLauncher(env: Env, request: Request): Launcher {
  return async (language, count, used) => {
    const races: BoatRace[] = [];
    const taken = new Set(used);
    for (let tries = 0; races.length < count && tries < count * 3; tries += 1) {
      const pages = await drawPoolPages(env, language, 2, null, {
        rand: Math.random,
        allowUpstream: () => allowRequest(env, request, "upstream", "miss"),
      });
      if (pages === null) break;
      const [start, target] = pages;
      if (start === undefined || target === undefined) break;
      const key = raceKey(start.pageId, target.pageId);
      if (taken.has(key)) continue;
      taken.add(key);
      races.push({
        startPageId: start.pageId,
        targetPageId: target.pageId,
        startTitle: start.title,
        targetTitle: target.title,
      });
    }
    return races;
  };
}

/** GET /api/solo/boats?lang — the Solo page's sea and harbor (see boats.ts), your own voyages marked; no user ids. */
async function handleSoloBoats(request: Request, env: Env): Promise<Response> {
  const language = langParam(new URL(request.url));
  if (language === null) return unsupportedLanguage();
  const user = await resolveSession(env, request, Date.now());
  const player = user === null ? null : playerOf(env, user);
  return Response.json(await fleet(env, language, player, Date.now(), poolLauncher(env, request)));
}

/**
 * What this Worker's KV already knows about a move (see NavHints): the from-page's
 * links and the clicked title's id. KV only — never a Wikipedia call — and null
 * when there is nothing to add. Built from KV, never from client-sent hints.
 */
async function navHints(
  env: Env,
  body: { fromPageId?: unknown; toTitle?: unknown; lang?: unknown },
): Promise<NavHints | null> {
  const language = typeof body.lang === "string" ? body.lang : "";
  if (!isSupportedLanguage(language) || typeof body.toTitle !== "string") return null;
  const fromPageId = body.fromPageId;
  const [raw, toPageId] = await Promise.all([
    typeof fromPageId === "number" && Number.isInteger(fromPageId)
      ? env.CACHE.get(articleCacheKey(language, fromPageId)).catch(() => null)
      : Promise.resolve(null),
    peekTitleCached(env, language, body.toTitle),
  ]);
  const fromLinks = linksFromCachedArticle(raw);
  if (fromLinks === null && toPageId === null) return null;
  return {
    language,
    ...(fromLinks !== null ? { fromLinks } : {}),
    ...(toPageId !== null ? { toPageId } : {}),
  };
}

/**
 * POST /api/solo/:roomId/navigate — validate one live move server-side. Shared
 * by all single-player modes (solo/daily/politics). The client sends the clicked
 * link's `toTitle` (+ `lang`); the server resolves it to a page id so the client
 * never has to. An explicit `toPageId` is still accepted (e.g. puzzle solo).
 */
async function handleSoloNavigate(request: Request, env: Env, roomId: string): Promise<Response> {
  const user = await resolveSession(env, request, Date.now());
  if (user === null) {
    return Response.json({ error: "unauthenticated" }, { status: 401 });
  }
  const body = (await request.json().catch(() => ({}))) as {
    actionId?: string;
    fromPageId?: number;
    toPageId?: number;
    toTitle?: string;
    lang?: string;
  };

  // The DO resolves/validates the destination (page id or title) itself. This
  // Worker runs where the player fetched the page and prefetched the link, so its
  // KV already holds both the page's links and the link's page id; handing them
  // over lets the DO validate the move without waiting on Wikipedia.
  const hints = await navHints(env, body);
  const stub = env.ROOM.get(env.ROOM.idFromName(roomId));
  const res = await stub.fetch(
    new Request(`https://room/${roomId}/navigate`, {
      method: "POST",
      body: JSON.stringify({
        userId: user.id,
        actionId: body.actionId ?? crypto.randomUUID(),
        fromPageId: body.fromPageId,
        ...(body.toPageId !== undefined ? { toPageId: body.toPageId } : {}),
        ...(body.toTitle !== undefined ? { toTitle: body.toTitle } : {}),
        ...(hints !== null ? { hints } : {}),
      }),
    }),
  );
  const ack = (await res.json()) as {
    type?: string;
    payload?: { currentPageId?: number };
  };

  // Bundle the next article in the same response to save a round-trip.
  if (ack.type === "NAVIGATION_ACK" && ack.payload?.currentPageId !== undefined) {
    // The move is already committed in the room, so a failure to bundle the next
    // article must never turn the ACK into an error — the client fetches it itself.
    try {
      const lang = isSupportedLanguage(body.lang ?? "en") ? (body.lang ?? "en") : "en";
      const articleRes = await handleArticle(env, lang, ack.payload.currentPageId, (u, init) =>
        fetch(u, init),
      );
      if (articleRes.ok) {
        const article = await articleRes.json();
        return Response.json({ ...ack, article });
      }
    } catch {
      // fall through to the bare ACK
    }
  }
  return Response.json(ack, { status: res.status });
}

/**
 * GET /api/prefetch/:lang/:title?from=:pageId — warm an article by title before
 * the player clicks it. Only a link of the page the player is on (`from`, read
 * from the article cache) is accepted, so this can't be used to make the server
 * fetch arbitrary Wikipedia pages; and each client may cause only so many
 * Wikipedia fetches a minute (the "upstream" limit; cached pages are free).
 */
export async function handlePrefetch(
  request: Request,
  env: Env,
  rawLang: string,
  rawTitle: string,
  upstream: FetchLike,
): Promise<Response> {
  const lang = rawLang.toLowerCase();
  if (!isSupportedLanguage(lang)) {
    return Response.json({ error: "unsupported_language" }, { status: 404 });
  }
  let title: string;
  try {
    title = decodeURIComponent(rawTitle);
  } catch {
    title = rawTitle;
  }
  const from = Number(new URL(request.url).searchParams.get("from"));
  if (!Number.isInteger(from) || from <= 0) {
    return Response.json({ error: "missing_from" }, { status: 400 });
  }
  const links = linksFromCachedArticle(await env.CACHE.get(articleCacheKey(lang, from)).catch(() => null));
  const wanted = normalizeTitle(title);
  if (links === null || !links.some((link) => normalizeTitle(link) === wanted)) {
    return Response.json({ error: "not_a_link" }, { status: 404 });
  }

  const allowUpstream = () => allowRequest(env, request, "upstream", "miss");
  let pageId = await peekTitleCached(env, lang, title);
  if (pageId === null) {
    if (!(await allowUpstream())) return rateLimited();
    pageId = await resolveTitleCached(env, lang, title);
  }
  if (pageId === null) {
    return Response.json({ error: "unresolved" }, { status: 404 });
  }
  return handleArticle(env, lang, pageId, upstream, { beforeUpstream: allowUpstream });
}

/** The head-to-head endpoints, switched off with MULTIPLAYER=off (solo modes don't use them). */
function isMultiplayerRoute(method: string, pathname: string): boolean {
  if (ROOM_CONNECT.test(pathname)) return true;
  if (method !== "POST") return false;
  return pathname === "/api/rooms" || pathname === "/api/rooms/join" || pathname.startsWith("/api/match/");
}

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
};

/** Worker-rendered pages (the /c/ share page) run no script at all. */
const PAGE_CSP =
  "default-src 'none'; img-src 'self' https: data:; style-src 'unsafe-inline'; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/**
 * Security headers on everything the Worker answers (static files get theirs
 * from apps/web/public/_headers). A WebSocket upgrade is passed through as is.
 */
export function withSecurityHeaders(response: Response): Response {
  if (response.status === 101 || response.webSocket !== null) return response;
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  if ((headers.get("content-type") ?? "").startsWith("text/html") && !headers.has("Content-Security-Policy")) {
    headers.set("Content-Security-Policy", PAGE_CSP);
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** POST /api/rooms/join — resolve an invite code to a room id. */
async function handleJoinRoom(request: Request, env: Env): Promise<Response> {
  const now = Date.now();
  // Invite-code enumeration protection: the router caps attempts per IP (strict tier).
  const body = (await request.json().catch(() => ({}))) as { inviteCode?: string };
  if (body.inviteCode === undefined || body.inviteCode === "") {
    return Response.json({ error: "missing_invite" }, { status: 400 });
  }
  const roomId = await resolveRoomByInvite(env, body.inviteCode, now);
  if (roomId === null) {
    return Response.json({ error: "room_not_found" }, { status: 404 });
  }
  return Response.json({ roomId });
}

/** Routes and crons; the exported Worker below adds security headers. */
const handler = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return Response.json({ ok: true });
    }

    // Head-to-head is hidden in the UI for now; its endpoints are closed too.
    if (env.MULTIPLAYER === "off" && isMultiplayerRoute(request.method, url.pathname)) {
      return Response.json({ error: "multiplayer_disabled" }, { status: 404 });
    }

    // Per-IP abuse limits (generous — see rate-limit.ts). Fails open.
    const limit = routeLimit(request.method, url.pathname);
    if (limit !== null && !(await allowRequest(env, request, limit.tier, limit.group))) {
      return rateLimited();
    }

    if (request.method === "GET" && url.pathname === "/api/session") {
      return handleSession(request, env);
    }

    if (request.method === "GET" && url.pathname === "/api/daily") {
      const language = url.searchParams.get("lang") ?? "en";
      const utcDate = new Date().toISOString().slice(0, 10);
      const challenge = await ensureDailyChallenge(env, utcDate, language);
      if (challenge === null) {
        return Response.json({ available: false, date: utcDate, language });
      }
      return Response.json({ available: true, date: utcDate, ...challenge });
    }

    if (request.method === "GET" && url.pathname === "/api/ghost") {
      const start = pageIdParam(url.searchParams.get("start"));
      const target = pageIdParam(url.searchParams.get("target"));
      if (start === null || target === null) {
        return Response.json({ error: "invalid_query" }, { status: 400 });
      }
      const ghost = await findGhost(env, {
        wikiLanguage: url.searchParams.get("lang") ?? "en",
        startPageId: start,
        targetPageId: target,
        rulesetVersion: url.searchParams.get("ruleset") ?? "v1",
      });
      if (ghost === null) {
        return Response.json({ available: false }, { status: 404 });
      }
      return Response.json({ available: true, ghost });
    }

    if (request.method === "GET" && url.pathname === "/api/daily/leaderboard") {
      return handleDailyLeaderboard(request, env);
    }

    // The result screen: where the game just finished stands (see standings.ts).
    if (request.method === "GET" && url.pathname === "/api/daily/standing") {
      return handleDailyStanding(request, env);
    }

    if (request.method === "POST" && url.pathname === "/api/session/name") {
      return handleSetName(request, env);
    }

    if (request.method === "GET" && url.pathname === "/api/politics/percentile") {
      return handlePoliticsPercentile(request, env);
    }

    if (request.method === "GET" && url.pathname === "/api/daily/percentile") {
      return handleDailyPercentile(request, env, "daily");
    }

    if (request.method === "GET" && url.pathname === "/api/daily/path") {
      return handleDailyPath(request, env);
    }

    // Every Custom Daily endpoint is gated by the owner's secret key. The mode is
    // unlisted; a request without the key gets a plain 404 — reads included, since
    // /standing and /percentile would otherwise publish the day's pick and confirm
    // the mode exists. The owner's /custom/<key> link carries the key through.
    if (url.pathname.startsWith("/api/custom/") && !customKeyMatches(env, url.searchParams.get("key"))) {
      return new Response("Not Found", { status: 404 });
    }

    // Custom Daily ("每日客製") — a second daily (random start → Politics) that
    // reuses the Daily's leaderboard/percentile/path plumbing via kind='custom'.
    if (request.method === "GET" && url.pathname === "/api/custom/leaderboard") {
      return handleDailyLeaderboard(request, env, "custom");
    }

    // The same board, rank and percentile as the Daily, for today's Custom Daily.
    if (request.method === "GET" && url.pathname === "/api/custom/standing") {
      return handleDailyStanding(request, env, "custom");
    }

    if (request.method === "GET" && url.pathname === "/api/custom/percentile") {
      return handleDailyPercentile(request, env, "custom");
    }

    if (request.method === "GET" && url.pathname === "/api/custom/path") {
      return handleDailyPath(request, env, "custom");
    }

    // A Solo race's board: everyone's best run of the same two pages, so friends
    // who raced a shared challenge link can be compared (see standings.ts).
    if (request.method === "GET" && url.pathname === "/api/solo/standing") {
      return handlePairStanding(request, env);
    }

    // The Solo page: its sea of boats, the dice, and title suggestions for its fields.
    if (request.method === "GET" && url.pathname === "/api/solo/boats") {
      return handleSoloBoats(request, env);
    }

    if (request.method === "GET" && url.pathname === "/api/solo/draw") {
      return handleSoloDraw(request, env);
    }

    if (request.method === "GET" && url.pathname === "/api/solo/search") {
      return handleSoloSearch(request, env);
    }

    if (request.method === "POST" && url.pathname === "/api/rooms") {
      return handleCreateRoom(request, env);
    }

    if (request.method === "POST" && url.pathname === "/api/rooms/join") {
      return handleJoinRoom(request, env);
    }

    if (request.method === "POST" && url.pathname === "/api/match/join") {
      return handleMatchJoin(request, env);
    }
    if (request.method === "POST" && url.pathname === "/api/match/poll") {
      return handleMatchPoll(request, env);
    }
    if (request.method === "POST" && url.pathname === "/api/match/cancel") {
      return handleMatchCancel(request, env);
    }

    if (request.method === "POST" && url.pathname === "/api/daily/start") {
      return handleDailyStart(request, env);
    }

    if (request.method === "POST" && url.pathname === "/api/politics/start") {
      return handlePoliticsStart(request, env);
    }

    if (request.method === "POST" && url.pathname === "/api/custom/start") {
      return handleCustomDailyStart(request, env);
    }

    if (request.method === "POST" && url.pathname === "/api/solo/live") {
      return handleSoloLiveStart(request, env);
    }

    if (request.method === "POST" && url.pathname === "/api/solo") {
      return handleSoloStart(request, env);
    }

    const soloNav = SOLO_NAVIGATE.exec(url.pathname);
    if (request.method === "POST" && soloNav) {
      return handleSoloNavigate(request, env, soloNav[1]!);
    }

    // The owner's private player counts (a secret link; anything else is a 404).
    const statsPage = STATS_PAGE.exec(url.pathname);
    if (request.method === "GET" && statsPage) {
      return handleOwnerStats(env, statsPage[1]!);
    }

    const challengePage = CHALLENGE_PAGE.exec(url.pathname);
    if (request.method === "GET" && challengePage) {
      const date = challengePage[1]!;
      const origin = url.origin;
      const challenge = await challengeByDate(env, date);
      const html = renderChallengePage({
        title: `WikiRace Daily ${date}`,
        description: challenge
          ? "Race from start to target using only Wikipedia links. How few clicks can you do it in?"
          : "WikiRace daily challenge.",
        imageUrl: `${origin}/og/${date}.png`,
        canonicalUrl: `${origin}/c/${date}`,
        appUrl: `${origin}/?daily=${date}`,
      });
      return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
    }

    const articleMatch = ARTICLE.exec(url.pathname);
    if (request.method === "GET" && articleMatch) {
      if (!isSupportedLanguage(articleMatch[1]!)) {
        return Response.json({ error: "unsupported_language" }, { status: 404 });
      }
      return handleArticle(
        env,
        articleMatch[1]!.toLowerCase(),
        Number(articleMatch[2]),
        (u, init) => fetch(u, init),
        // Any page id can be asked for: cap the Wikipedia fetches one client causes.
        { beforeUpstream: () => allowRequest(env, request, "upstream", "miss") },
      );
    }

    // Prefetch a link of the current page by TITLE (see handlePrefetch), so the
    // click renders near-instantly. Best-effort: the client ignores failures.
    const prefetchMatch = PREFETCH.exec(url.pathname);
    if (request.method === "GET" && prefetchMatch) {
      return handlePrefetch(request, env, prefetchMatch[1]!, prefetchMatch[2]!, (u, init) => fetch(u, init));
    }

    const roomMatch = ROOM_CONNECT.exec(url.pathname);
    if (roomMatch) {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return new Response("Expected WebSocket upgrade", { status: 426 });
      }
      const roomId = roomMatch[1]!;
      const stub = env.ROOM.get(env.ROOM.idFromName(roomId));
      return stub.fetch(new Request(`https://room/${roomId}/connect`, request));
    }

    return new Response("Not Found", { status: 404 });
  },

  /**
   * Crons. Every 10 minutes: warm one slice of the Solo start pool (see warm.ts).
   * UTC midnight: publish the day's daily challenge, if one is scheduled.
   */
  async scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    if (controller.cron === SOLO_WARM_CRON) {
      if (env.WARM_ON_CRON === "true") {
        const result = await warmSoloSlice(env, controller.scheduledTime, (u, init) => fetch(u, init));
        console.log(JSON.stringify({ event: "solo_warm", ...result }));
      }
      return;
    }
    const date = new Date(controller.scheduledTime).toISOString().slice(0, 10);
    const definition = getScheduledChallenge(date);
    if (definition !== null) {
      await publishDailyChallenge(
        env,
        definition,
        (language) =>
          new WikipediaClient({ language, fetch: retryingFetch((u, init) => fetch(u, init)) }),
      );
    }
    // Live only (WARM_ON_CRON unset in tests → no network): pre-create today's
    // Daily and warm the pages every player hits — the Daily start/target and the
    // Politics target — so the first players of the day don't wait on a cold fetch.
    if (env.WARM_ON_CRON === "true") {
      await warmPredictable(env, date);
    }
  },
} satisfies ExportedHandler<Env>;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return withSecurityHeaders(await handler.fetch(request, env));
  },
  scheduled: handler.scheduled,
} satisfies ExportedHandler<Env>;
