export interface Env {
  /** Durable Object namespace hosting one authoritative room/match per id. */
  ROOM: DurableObjectNamespace;
  /** Singleton public matchmaking queue. */
  MATCHMAKER: DurableObjectNamespace;
  /** D1 database: players, challenges, results, leaderboards. */
  DB: D1Database;
  /** KV cache for eventually-consistent article/snapshot data. */
  CACHE: KVNamespace;
  /** "true" on live envs → the daily cron pre-warms shared pages. Unset in tests. */
  WARM_ON_CRON?: string;
  /** Rate Limiting bindings (wrangler.toml [[ratelimits]]) — see rate-limit.ts. */
  RL_STRICT?: RateLimit;
  RL_NORMAL?: RateLimit;
  RL_HEAVY?: RateLimit;
  RL_UPSTREAM?: RateLimit;
  /**
   * "off" turns off the head-to-head endpoints (friend rooms, Quick Match queue,
   * room WebSockets) while the UI hides them. Unset (tests) = on.
   */
  MULTIPLAYER?: string;
  /**
   * Secret key gating the unlisted Custom Daily ("每日客製"): only requests whose
   * ?key matches can start it. Unset → a committed default (see live.ts) is used,
   * so the link works without extra setup; set this to rotate the link without a
   * code change. Never shipped to the browser (server-only).
   */
  CUSTOM_DAILY_KEY?: string;
  /**
   * Secret key of the owner's private player-count page, /stats/<key>. Unset →
   * a committed default (see owner-stats.ts); set it to change the link.
   */
  STATS_KEY?: string;
  /**
   * The owner's player names, comma-separated (any case): browsers named one of
   * them are counted apart on the stats page. Unset → "ch3ohchun".
   */
  STATS_OWNER_NAMES?: string;
}
