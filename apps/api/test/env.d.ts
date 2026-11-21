import type { D1Migration } from "@cloudflare/vitest-plugin";

declare global {
  namespace Cloudflare {
    interface Env {
      ROOM: DurableObjectNamespace;
      MATCHMAKER: DurableObjectNamespace;
      DB: D1Database;
      CACHE: KVNamespace;
      RL_STRICT?: RateLimit;
      RL_NORMAL?: RateLimit;
      RL_HEAVY?: RateLimit;
      /** Injected by vitest.config.ts for the migration setup file. */
      TEST_MIGRATIONS: D1Migration[];
    }
  }
}
