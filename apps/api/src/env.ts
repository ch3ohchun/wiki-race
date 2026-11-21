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
}
