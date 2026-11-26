import type { Article } from "../game/types";

/** Single-player live modes exposed in the UI. */
export type LiveMode = "solo" | "daily" | "politics" | "custom";

export interface StartResult {
  roomId: string;
  matchId: string | null;
  startPageId: number;
  targetPageId: number;
  wikiLanguage: string;
  startTitle?: string;
  targetTitle?: string;
  /** What the target is about: its article's opening sentence (null if unknown). */
  targetSummary?: string | null;
  /** The start article, bundled by the server so the game can render at once. */
  startArticle?: Article | null;
  /** The game's time limit; the server ends the game after it. */
  limitMs?: number;
}

export interface NavResult {
  type: "NAVIGATION_ACK" | "ERROR" | string;
  payload: {
    accepted?: boolean;
    steps?: number;
    currentPageId?: number;
    /** On the move that reached the target: the official time, as the rankings record it. */
    elapsedMs?: number;
    code?: string;
    message?: string;
  };
  /** The next article, bundled to save a round-trip (present on accepted moves). */
  article?: Article;
}

// Same-origin by default (the SPA is served from the same Worker as the API).
// VITE_API_BASE can point the dev build at a deployed API.
const API_BASE = import.meta.env.VITE_API_BASE ?? "";

const START_PATH: Record<LiveMode, string> = {
  solo: "/api/solo/live",
  daily: "/api/daily/start",
  politics: "/api/politics/start",
  custom: "/api/custom/start",
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`API ${status}: ${code}`);
    this.name = "ApiError";
  }
}

// One session check per page load (per fetch implementation, so tests stay
// independent): later games skip the round-trip.
const sessionReady = new WeakMap<typeof fetch, Promise<void>>();

/**
 * Ensure an anonymous session cookie exists. A 401 means the cookie is dead (the
 * server clears it in that response), so one retry gets a fresh guest session.
 */
export function ensureSession(fetchFn: typeof fetch = fetch): Promise<void> {
  const cached = sessionReady.get(fetchFn);
  if (cached !== undefined) return cached;
  const ready = (async () => {
    let res = await fetchFn(`${API_BASE}/api/session`, { credentials: "same-origin" });
    if (res.status === 401) {
      res = await fetchFn(`${API_BASE}/api/session`, { credentials: "same-origin" });
    }
    // fetch() doesn't reject on 429/5xx: without this a failed check would be
    // memoized as success and every later game start would fail until reload.
    if (!res.ok) throw new ApiError(res.status, "session_failed");
  })();
  sessionReady.set(fetchFn, ready);
  // Don't memoize a failure: the next game start tries again.
  ready.catch(() => sessionReady.delete(fetchFn));
  return ready;
}

export interface SessionInfo {
  userId: string;
  displayName: string;
}

/** Ensure a session and return the player's id + display name (for WS frames). */
export async function getSession(fetchFn: typeof fetch = fetch): Promise<SessionInfo> {
  const res = await fetchFn(`${API_BASE}/api/session`, { credentials: "same-origin" });
  const data = (await res.json().catch(() => ({}))) as {
    user?: { id?: string; displayName?: string };
  };
  return { userId: data.user?.id ?? "", displayName: data.user?.displayName ?? "Racer" };
}

export type MatchJoinResult =
  | { status: "matched"; ticket: string; roomId: string }
  | { status: "waiting"; ticket: string };

export type MatchPollResult =
  | { status: "matched"; roomId: string }
  | { status: "waiting" }
  | { status: "timeout"; fallback: string[] }
  | { status: "expired" };

export async function matchJoin(
  language: string,
  fetchFn: typeof fetch = fetch,
): Promise<MatchJoinResult> {
  const res = await fetchFn(`${API_BASE}/api/match/join?lang=${encodeURIComponent(language)}`, {
    method: "POST",
    credentials: "same-origin",
  });
  return (await res.json()) as MatchJoinResult;
}

export async function matchPoll(
  ticket: string,
  fetchFn: typeof fetch = fetch,
): Promise<MatchPollResult> {
  const res = await fetchFn(`${API_BASE}/api/match/poll`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ticket }),
  });
  return (await res.json()) as MatchPollResult;
}

/** % of players you beat by steps for a mode (politics/daily/custom); null if too few. */
export async function getPercentile(
  mode: "politics" | "daily" | "custom",
  language: string,
  steps: number,
  fetchFn: typeof fetch = fetch,
  // The unlisted Custom Daily gates every endpoint on the owner's key.
  key?: string,
): Promise<number | null> {
  try {
    const keyQuery = key ? `&key=${encodeURIComponent(key)}` : "";
    const res = await fetchFn(
      `${API_BASE}/api/${mode}/percentile?lang=${encodeURIComponent(language)}&steps=${steps}${keyQuery}`,
      { credentials: "same-origin" },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { percentile?: number | null };
    return data.percentile ?? null;
  } catch {
    return null;
  }
}

export async function matchCancel(ticket: string, fetchFn: typeof fetch = fetch): Promise<void> {
  await fetchFn(`${API_BASE}/api/match/cancel`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ticket }),
  });
}

/** A race given by its two pages (page ids): what a challenge link carries. */
export interface RacePages {
  from: number;
  to: number;
}

/** How a Solo race was chosen on the Solo page (none: a friend's challenge link). */
export type RaceVia = "dice" | "pick" | "boat";

export interface StartOptions {
  /** The unlisted Custom Daily needs the owner's key; other modes ignore it. */
  key?: string;
  /** Solo: race these two pages — picked on the Solo page, or a friend's challenge link — instead of two random ones. */
  race?: RacePages;
  /** How `race` was chosen on the Solo page; the server records the game under it. */
  via?: RaceVia;
}

export async function startMatch(
  mode: LiveMode,
  language: string,
  fetchFn: typeof fetch = fetch,
  options: StartOptions = {},
): Promise<StartResult> {
  const keyQuery = options.key ? `&key=${encodeURIComponent(options.key)}` : "";
  const raceQuery = options.race
    ? `&from=${options.race.from}&to=${options.race.to}${options.via ? `&via=${options.via}` : ""}`
    : "";
  const res = await fetchFn(
    `${API_BASE}${START_PATH[mode]}?lang=${encodeURIComponent(language)}${keyQuery}${raceQuery}`,
    {
      method: "POST",
      credentials: "same-origin",
    },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(res.status, body.error ?? "start_failed");
  }
  return (await res.json()) as StartResult;
}

export async function getArticle(
  language: string,
  pageId: number,
  fetchFn: typeof fetch = fetch,
): Promise<Article> {
  const res = await fetchFn(
    `${API_BASE}/api/article/${encodeURIComponent(language)}/${pageId}`,
    { credentials: "same-origin" },
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(res.status, body.error ?? "article_failed");
  }
  return (await res.json()) as Article;
}

/** Thrown by prefetchArticle when the server rate-limits prefetching (HTTP 429). */
export class PrefetchThrottled extends Error {
  constructor() {
    super("prefetch rate limited");
    this.name = "PrefetchThrottled";
  }
}

/**
 * Warm an article by TITLE (resolve → cache on the server, return it). Used to
 * prefetch a link before the player clicks it. Best-effort: returns null on any
 * failure, so callers can ignore it — except a 429, which throws
 * {@link PrefetchThrottled} so the prefetcher can back off.
 *
 * `fromPageId` is the page the link is on: the server only warms links of that
 * page, so the endpoint can't be used to fetch arbitrary Wikipedia pages.
 */
export async function prefetchArticle(
  language: string,
  title: string,
  fetchFn: typeof fetch = fetch,
  fromPageId?: number,
): Promise<Article | null> {
  const from = fromPageId === undefined ? "" : `?from=${fromPageId}`;
  let res: Response;
  try {
    res = await fetchFn(
      `${API_BASE}/api/prefetch/${encodeURIComponent(language)}/${encodeURIComponent(title)}${from}`,
      { credentials: "same-origin" },
    );
  } catch {
    return null;
  }
  if (res.status === 429) throw new PrefetchThrottled();
  if (!res.ok) return null;
  try {
    return (await res.json()) as Article;
  } catch {
    return null;
  }
}

/** Give up on a move request that hasn't answered in this long (then it is retried). */
const NAVIGATE_TIMEOUT_MS = 10_000;

/**
 * Send one move. Pass the same `actionId` when retrying a move whose response
 * was lost: the server applies each action once and answers a repeat with the
 * current state, so a retry can never count a step twice.
 */
export async function navigate(
  roomId: string,
  move: { fromPageId: number; toTitle: string; language: string; actionId?: string },
  fetchFn: typeof fetch = fetch,
): Promise<NavResult> {
  const res = await fetchFn(`${API_BASE}/api/solo/${roomId}/navigate`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    ...(typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? { signal: AbortSignal.timeout(NAVIGATE_TIMEOUT_MS) }
      : {}),
    body: JSON.stringify({
      actionId: move.actionId ?? crypto.randomUUID(),
      fromPageId: move.fromPageId,
      toTitle: move.toTitle,
      lang: move.language,
    }),
  });
  return (await res.json()) as NavResult;
}

/** One row of a top 10: a player's best run (names only: no ids leave the server). */
export interface BoardRow {
  rank: number;
  name: string;
  steps: number;
  elapsedMs: number;
  /** Which of the player's finishes of the race this best run was (1 = their first). */
  attempt?: number;
  /** This row is you. */
  you: boolean;
}

/**
 * A race's board: today's for a once-a-day race (the Daily, the Custom Daily),
 * or — "pair" — everyone's for a Solo race's two pages, the race a challenge
 * link sends friends to.
 */
export interface BoardStanding {
  mode: "daily" | "custom" | "pair";
  /** Ranked players. */
  total: number;
  /** A Solo race's board: different players who set out on it, finished or not. */
  tried?: number;
  /** Players a boat of this race needs to dock (the server's DOCK_CREW); the boat note uses it. */
  needed?: number;
  /** Your ranked result: your best run (`thisRun` if it's the one just played). */
  you: { rank: number; steps: number; elapsedMs: number; attempt?: number; thisRun: boolean } | null;
  top: BoardRow[];
}

function boardOf(mode: BoardStanding["mode"], data: Record<string, unknown>): BoardStanding {
  return {
    mode,
    total: Number(data.total ?? 0),
    ...(typeof data.tried === "number" ? { tried: data.tried } : {}),
    ...(typeof data.needed === "number" ? { needed: data.needed } : {}),
    you: (data.you as BoardStanding["you"]) ?? null,
    top: Array.isArray(data.top) ? (data.top as BoardRow[]) : [],
  };
}

/** Politics: how the run did against the players who set out from the same start. */
export interface StartStanding {
  mode: "politics";
  percentile: number | null;
  /** Other players from this start; null if this game isn't ranked. */
  others: number | null;
}

/**
 * Where a finished game stands against the others, for the result screen. The
 * server places the game it recorded for this browser, so it is always compared
 * with the same race: a daily with today's players of that daily, Politics with
 * players who set out from the same start page.
 */
export type Standing = BoardStanding | StartStanding;

/** Where the game just finished stands, or null if that can't be told right now. */
export async function getStanding(
  mode: "daily" | "custom" | "politics",
  language: string,
  steps: number,
  fetchFn: typeof fetch = fetch,
  // The unlisted Custom Daily gates every endpoint on the owner's key.
  key?: string,
): Promise<Standing | null> {
  try {
    const lang = encodeURIComponent(language);
    const keyQuery = key ? `&key=${encodeURIComponent(key)}` : "";
    const url =
      mode === "politics"
        ? `${API_BASE}/api/politics/percentile?lang=${lang}&steps=${steps}`
        : `${API_BASE}/api/${mode}/standing?lang=${lang}${keyQuery}`;
    const res = await fetchFn(url, { credentials: "same-origin" });
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, unknown>;
    if (mode !== "politics") return boardOf(mode, data);
    return {
      mode,
      percentile: typeof data.percentile === "number" ? data.percentile : null,
      others: typeof data.others === "number" ? data.others : null,
    };
  } catch {
    return null;
  }
}

/** A Solo race's board: everyone's best run of the same two pages; null if it can't be told. */
export async function getPairStanding(
  language: string,
  race: RacePages,
  fetchFn: typeof fetch = fetch,
): Promise<BoardStanding | null> {
  try {
    const res = await fetchFn(
      `${API_BASE}/api/solo/standing?lang=${encodeURIComponent(language)}&from=${race.from}&to=${race.to}`,
      { credentials: "same-origin" },
    );
    if (!res.ok) return null;
    return boardOf("pair", (await res.json()) as Record<string, unknown>);
  } catch {
    return null;
  }
}

// The name last saved this page load, per fetch implementation (tests stay independent).
const savedName = new WeakMap<typeof fetch, string>();

/**
 * Show this name next to the player's results on the rankings. There are no
 * accounts: the name lives in the browser and is sent along once per visit
 * (or when it changes). Best effort — a failure just keeps the old name.
 */
export async function saveDisplayName(
  name: string,
  fetchFn: typeof fetch = fetch,
  // The owner's stats key, so a reserved owner name may be claimed on this device.
  key?: string,
): Promise<void> {
  if (savedName.get(fetchFn) === name) return;
  try {
    const keyQuery = key ? `?key=${encodeURIComponent(key)}` : "";
    const res = await fetchFn(`${API_BASE}/api/session/name${keyQuery}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name }),
    });
    if (res.ok) savedName.set(fetchFn, name);
  } catch {
    // offline or blocked: try again next game
  }
}

/** A page as the Solo page shows it: its id, and the title the reader will see. */
export interface PageChoice {
  pageId: number;
  title: string;
}

/**
 * Title suggestions for what the player typed (articles only, in Wikipedia's
 * search order); null when the search can't be done right now.
 */
export async function searchArticles(
  language: string,
  query: string,
  fetchFn: typeof fetch = fetch,
): Promise<PageChoice[] | null> {
  try {
    const res = await fetchFn(
      `${API_BASE}/api/solo/search?lang=${encodeURIComponent(language)}&q=${encodeURIComponent(query)}`,
      { credentials: "same-origin" },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { results?: PageChoice[] };
    return Array.isArray(data.results) ? data.results : null;
  } catch {
    return null;
  }
}

/** The dice: one or two random articles of the curated pool (never `not`); null when it can't draw now. */
export async function drawPages(
  language: string,
  count: 1 | 2,
  not: number | null = null,
  fetchFn: typeof fetch = fetch,
): Promise<PageChoice[] | null> {
  try {
    const notQuery = not === null ? "" : `&not=${not}`;
    const res = await fetchFn(
      `${API_BASE}/api/solo/draw?lang=${encodeURIComponent(language)}&n=${count}${notQuery}`,
      { credentials: "same-origin" },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { pages?: PageChoice[] };
    return Array.isArray(data.pages) && data.pages.length === count ? data.pages : null;
  } catch {
    return null;
  }
}

/** A boat at sea on the Solo page: a race the game put out for everyone to sail. */
export interface Boat {
  from: number;
  to: number;
  startTitle: string;
  targetTitle: string;
  /** Different players who set out on it. */
  tried: number;
  /** Different players who reached its target (it docks at `needed`). */
  docked: number;
  /** The fewest steps anyone needed, or null if nobody arrived yet. */
  bestSteps: number | null;
  /** This player: arrived, set out without arriving, or not yet. */
  you: "docked" | "tried" | null;
}

/** A boat that docked, with the first players who brought it in. */
export interface DockedBoat {
  from: number;
  to: number;
  startTitle: string;
  targetTitle: string;
  dockedAt: number;
  bestSteps: number | null;
  crew: string[];
}

export interface Fleet {
  /** Players a boat needs to dock. */
  needed: number;
  boats: Boat[];
  harbor: DockedBoat[];
}

/** The Solo page's sea and harbor; null when they can't be had right now. */
export async function getBoats(language: string, fetchFn: typeof fetch = fetch): Promise<Fleet | null> {
  try {
    const res = await fetchFn(`${API_BASE}/api/solo/boats?lang=${encodeURIComponent(language)}`, {
      credentials: "same-origin",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<Fleet>;
    if (!Array.isArray(data.boats)) return null;
    return {
      needed: typeof data.needed === "number" ? data.needed : 3,
      boats: data.boats,
      harbor: Array.isArray(data.harbor) ? data.harbor : [],
    };
  } catch {
    return null;
  }
}
