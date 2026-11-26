import type { Env } from "./env";

/**
 * Per-IP rate limiting on Cloudflare's Rate Limiting binding (wrangler.toml
 * `[[ratelimits]]`). Unlike the old KV counter it costs no KV write per request
 * and is atomic per location. Three tiers, each a fixed limit per 60s:
 *
 * - strict   (10/min)   — invite-code guessing
 * - normal   (60/min)   — creating things: guest sessions, games, rooms
 * - heavy    (1200/min) — gameplay reads: articles, prefetch, moves, queue polls
 * - upstream (300/min)  — Wikipedia fetches a client causes through public reads
 *   (cache misses only), so nobody can push our traffic to Wikipedia up to the
 *   point where it throttles or blocks the game for everyone
 *
 * Limits are per IP (per /64 for IPv6) and per route group, and generous on
 * purpose: a school or office NAT can put many real players behind one
 * address, and the goal is only to stop scripted abuse, never to throttle a
 * real game. Speculative prefetch has its own group so it can't starve the
 * loads a game needs.
 */
export type LimitTier = "strict" | "normal" | "heavy" | "upstream";

export interface RouteLimit {
  tier: LimitTier;
  /** Separate counter per route group, so e.g. polling never eats the article budget. */
  group: string;
}

const ROOM_CONNECT = /^\/rooms\/[0-9a-f-]{36}\/connect$/i;
const SOLO_NAVIGATE = /^\/api\/solo\/[0-9a-f-]{36}\/navigate$/i;
const START_PATHS = new Set([
  "/api/rooms",
  "/api/match/join",
  "/api/daily/start",
  "/api/custom/start",
  "/api/politics/start",
  "/api/solo/live",
  "/api/solo",
]);

/** Which limit applies to a request, or null for unlimited (health, static). */
export function routeLimit(method: string, pathname: string): RouteLimit | null {
  if (pathname === "/health") return null;
  if (method === "POST" && pathname === "/api/rooms/join") return { tier: "strict", group: "join" };
  if (method === "POST" && START_PATHS.has(pathname)) return { tier: "normal", group: "start" };
  if (ROOM_CONNECT.test(pathname)) return { tier: "normal", group: "ws" };
  if (method === "POST" && SOLO_NAVIGATE.test(pathname)) return { tier: "heavy", group: "nav" };
  if (method === "POST" && pathname.startsWith("/api/match/")) return { tier: "heavy", group: "poll" };
  // Prefetch is speculative and bursty; it gets its own budget so it can never
  // starve the article loads a game actually needs.
  if (pathname.startsWith("/api/prefetch/")) return { tier: "heavy", group: "prefetch" };
  if (pathname.startsWith("/api/article/")) return { tier: "heavy", group: "read" };
  // /api/session is limited inside its handler (only guest creation costs anything).
  if (pathname === "/api/session") return null;
  // Setting your name writes to the database, like creating things.
  if (method === "POST" && pathname === "/api/session/name") return { tier: "normal", group: "name" };
  // The owner's stats page: a few views a minute is plenty, and guessing keys stays slow.
  if (pathname.startsWith("/stats/")) return { tier: "strict", group: "stats" };
  // The Solo page's sea and dice: /boats writes the boats table (joins, docking,
  // retiring) and /draw can fetch pages. Both are loaded once per lobby visit, so
  // they get their own 'normal' budget instead of a 1200/min slice of the shared
  // 'meta' counter the cheap result-screen reads use.
  if (method === "GET" && (pathname === "/api/solo/boats" || pathname === "/api/solo/draw")) {
    return { tier: "normal", group: "solo" };
  }
  // Title search is typed and debounced, so it needs more headroom; its own counter.
  if (method === "GET" && pathname === "/api/solo/search") return { tier: "heavy", group: "search" };
  if (pathname.startsWith("/api/") || pathname.startsWith("/c/")) return { tier: "heavy", group: "meta" };
  return null;
}

/**
 * The rate-limit bucket for a client address. IPv6 clients usually control a
 * whole /64 and can rotate through it freely, so they are bucketed per /64;
 * IPv4 (and anything unparseable) per address.
 */
export function clientBucket(ip: string): string {
  if (!ip.includes(":") || ip.includes(".")) return ip; // IPv4, or IPv4-mapped IPv6
  const [head = "", tail] = ip.toLowerCase().split("::", 2);
  const headGroups = head === "" ? [] : head.split(":");
  const tailGroups = tail === undefined || tail === "" ? [] : tail.split(":");
  const fill = tail === undefined ? 0 : 8 - headGroups.length - tailGroups.length;
  const groups = [...headGroups, ...Array<string>(Math.max(0, fill)).fill("0"), ...tailGroups];
  if (groups.length !== 8) return ip;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

function bindingFor(env: Env, tier: LimitTier): RateLimit | undefined {
  if (tier === "strict") return env.RL_STRICT;
  if (tier === "normal") return env.RL_NORMAL;
  if (tier === "upstream") return env.RL_UPSTREAM;
  return env.RL_HEAVY;
}

/**
 * True if the request may proceed. Fails open: no binding configured, no client
 * IP (only possible outside Cloudflare, e.g. tests), or a limiter error never
 * blocks a player.
 */
export async function allowRequest(
  env: Env,
  request: Request,
  tier: LimitTier,
  group: string,
): Promise<boolean> {
  const ip = request.headers.get("CF-Connecting-IP");
  const binding = bindingFor(env, tier);
  if (ip === null || binding === undefined) return true;
  try {
    return (await binding.limit({ key: `${group}:${clientBucket(ip)}` })).success;
  } catch {
    return true;
  }
}

/** The 429 sent when a limit is hit. */
export function rateLimited(): Response {
  return Response.json(
    { error: "rate_limited" },
    { status: 429, headers: { "Retry-After": "60" } },
  );
}
