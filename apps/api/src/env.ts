export interface Env {
  /** Durable Object namespace hosting one authoritative room/match per id. */
  ROOM: DurableObjectNamespace;
  /** Singleton public matchmaking queue. */
  MATCHMAKER: DurableObjectNamespace;
  /** D1 database: players, challenges, results, leaderboards. */
  DB: D1Database;
  /** KV cache for eventually-consistent article/snapshot data. */
  CACHE: KVNamespace;
}
