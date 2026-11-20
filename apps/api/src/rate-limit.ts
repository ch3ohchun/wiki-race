import type { Env } from "./env";

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  limit: number;
}

/**
 * Fixed-window rate limiter backed by KV. Approximate (KV increments aren't
 * atomic) but sufficient to blunt abuse — brute-forcing invite codes, API/WS
 * floods, bot bulk submissions (PRD §9.3).
 */
export async function checkRateLimit(
  env: Env,
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): Promise<RateLimitResult> {
  const window = Math.floor(now / windowMs);
  const kvKey = `rl:${key}:${window}`;
  const current = Number((await env.CACHE.get(kvKey)) ?? "0");
  const count = current + 1;
  // KV min TTL is 60s; the window key rotates anyway, so a longer TTL is harmless.
  await env.CACHE.put(kvKey, String(count), {
    expirationTtl: Math.max(60, Math.ceil(windowMs / 1000) + 60),
  });
  return { allowed: count <= limit, count, limit };
}

/** Client IP for rate-limit bucketing (Cloudflare header), or a fallback. */
export function clientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP") ?? "unknown";
}
