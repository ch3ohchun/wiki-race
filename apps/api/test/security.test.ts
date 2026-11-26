import { SELF, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { isAnomalousResult } from "../src/anti-cheat";
import { getDailyLeaderboard, submitDailyResult } from "../src/daily";
import { allowRequest, clientBucket, routeLimit } from "../src/rate-limit";

async function seedUser(id: string): Promise<void> {
  await env.DB.prepare("INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?,?,?)")
    .bind(id, id, 0)
    .run();
}
async function seedMatch(id: string): Promise<void> {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO matches (id, mode, wiki_language, start_page_id, target_page_id, ruleset_version, status) VALUES (?,?,?,?,?,?,?)",
  )
    .bind(id, "daily", "en", 1, 2, "v1", "finished")
    .run();
}

describe("rate limiting", () => {
  function fakeLimiter(limit: number) {
    const counts = new Map<string, number>();
    const keys: string[] = [];
    const binding = {
      limit: async ({ key }: { key: string }) => {
        keys.push(key);
        const n = (counts.get(key) ?? 0) + 1;
        counts.set(key, n);
        return { success: n <= limit };
      },
    } as unknown as RateLimit;
    return { binding, keys };
  }
  const withIp = (ip: string) => new Request("https://x/", { headers: { "CF-Connecting-IP": ip } });

  it("allows up to the limit then blocks, per group and IP", async () => {
    const { binding, keys } = fakeLimiter(2);
    const e = { ...env, RL_NORMAL: binding };
    expect(await allowRequest(e, withIp("1.1.1.1"), "normal", "start")).toBe(true);
    expect(await allowRequest(e, withIp("1.1.1.1"), "normal", "start")).toBe(true);
    expect(await allowRequest(e, withIp("1.1.1.1"), "normal", "start")).toBe(false);
    // other IP and other group have their own counters
    expect(await allowRequest(e, withIp("2.2.2.2"), "normal", "start")).toBe(true);
    expect(await allowRequest(e, withIp("1.1.1.1"), "normal", "events")).toBe(true);
    expect(keys[0]).toBe("start:1.1.1.1");
  });

  it("fails open: no client IP, no binding, or a limiter error never blocks a player", async () => {
    const { binding } = fakeLimiter(0);
    expect(await allowRequest({ ...env, RL_NORMAL: binding }, new Request("https://x/"), "normal", "g")).toBe(true);
    const { RL_NORMAL: _unused, ...noBinding } = { ...env, RL_NORMAL: binding };
    expect(await allowRequest(noBinding, withIp("1.1.1.1"), "normal", "g")).toBe(true);
    const broken = { limit: async () => { throw new Error("down"); } } as unknown as RateLimit;
    expect(await allowRequest({ ...env, RL_NORMAL: broken }, withIp("1.1.1.1"), "normal", "g")).toBe(true);
  });

  it("buckets IPv6 clients per /64 (address rotation can't dodge limits), IPv4 per address", () => {
    expect(clientBucket("203.0.113.7")).toBe("203.0.113.7");
    expect(clientBucket("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(clientBucket("2001:db8:1:2:bbbb:cccc:dddd:eeee")).toBe("2001:db8:1:2::/64");
    expect(clientBucket("2001:0db8:0001:0002::9")).toBe("2001:db8:1:2::/64");
    expect(clientBucket("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(clientBucket("::ffff:203.0.113.7")).toBe("::ffff:203.0.113.7");
  });

  it("classifies routes into tiers", () => {
    expect(routeLimit("GET", "/health")).toBeNull();
    expect(routeLimit("GET", "/api/session")).toBeNull();
    expect(routeLimit("GET", "/assets/index.js")).toBeNull();
    expect(routeLimit("POST", "/api/rooms/join")).toEqual({ tier: "strict", group: "join" });
    expect(routeLimit("POST", "/api/solo/live")).toEqual({ tier: "normal", group: "start" });
    expect(routeLimit("GET", "/api/prefetch/en/Science")).toEqual({ tier: "heavy", group: "prefetch" });
    expect(routeLimit("GET", "/api/article/en/123")).toEqual({ tier: "heavy", group: "read" });
    expect(routeLimit("POST", "/api/match/poll")).toEqual({ tier: "heavy", group: "poll" });
    expect(
      routeLimit("POST", "/api/solo/0b6a1c1e-1111-4222-8333-444455556666/navigate"),
    ).toEqual({ tier: "heavy", group: "nav" });
    expect(
      routeLimit("GET", "/rooms/0b6a1c1e-1111-4222-8333-444455556666/connect"),
    ).toEqual({ tier: "normal", group: "ws" });
    expect(routeLimit("GET", "/api/daily/percentile")).toEqual({ tier: "heavy", group: "meta" });
    // The mutating/costly Solo reads get their own budget, apart from the "meta" reads.
    expect(routeLimit("GET", "/api/solo/boats")).toEqual({ tier: "normal", group: "solo" });
    expect(routeLimit("GET", "/api/solo/draw")).toEqual({ tier: "normal", group: "solo" });
    expect(routeLimit("GET", "/api/solo/search")).toEqual({ tier: "heavy", group: "search" });
  });
});

describe("invite-code enumeration protection", () => {
  it("returns 429 after too many join attempts from one IP", async () => {
    const headers = { "CF-Connecting-IP": "9.9.9.9", "content-type": "application/json" };
    const body = JSON.stringify({ inviteCode: "ZZZZZZZZ" });
    for (let i = 0; i < 10; i += 1) {
      const res = await SELF.fetch("https://wikirace.test/api/rooms/join", { method: "POST", headers, body });
      expect(res.status).toBe(404); // unknown code, but not yet rate-limited
    }
    const blocked = await SELF.fetch("https://wikirace.test/api/rooms/join", { method: "POST", headers, body });
    expect(blocked.status).toBe(429);
  });
});

describe("leaderboard anomaly detection", () => {
  it("flags impossible results", () => {
    expect(isAnomalousResult(0, 1000)).toBe(true); // 0 steps
    expect(isAnomalousResult(5, 100)).toBe(true); // 20ms/step — superhuman
    expect(isAnomalousResult(5, -1)).toBe(true); // negative time
    expect(isAnomalousResult(5, 5000)).toBe(false); // plausible
  });

  it("stores anomalous results but excludes them from the leaderboard", async () => {
    const challengeId = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO challenges (id, challenge_date, start_concept_id, target_concept_id, status, published_at) VALUES (?,?,?,?,?,?)",
    )
      .bind(challengeId, "2027-09-01", "s", "t", "published", 0)
      .run();
    await seedUser("sec-a");
    await seedUser("sec-b");
    await seedMatch("sec-ma");
    await seedMatch("sec-mb");

    const normal = await submitDailyResult(env, {
      challengeId,
      wikiLanguage: "en",
      userId: "sec-a",
      matchId: "sec-ma",
      steps: 3,
      elapsedMs: 5000,
      finished: true,
    });
    expect(normal.reason).toBe("ranked");

    const cheat = await submitDailyResult(env, {
      challengeId,
      wikiLanguage: "en",
      userId: "sec-b",
      matchId: "sec-mb",
      steps: 3,
      elapsedMs: 50, // impossibly fast
      finished: true,
    });
    expect(cheat).toEqual({ ranked: false, reason: "anomalous" });

    const board = await getDailyLeaderboard(env, challengeId, "en");
    expect(board.map((e) => e.userId)).toEqual(["sec-a"]); // cheat excluded
  });
});

describe("session token confidentiality", () => {
  it("never exposes the session token in the response body", async () => {
    const res = await SELF.fetch("https://wikirace.test/api/session");
    const setCookie = res.headers.get("Set-Cookie") ?? "";
    const token = setCookie.split(";")[0]?.split("=")[1] ?? "";
    expect(token.length).toBeGreaterThan(16);

    const body = await res.text();
    expect(body).not.toContain(token); // token lives only in the HttpOnly cookie
    const json = JSON.parse(body) as { user: Record<string, unknown> };
    expect(json.user.token).toBeUndefined();
    expect(json.user.tokenHash).toBeUndefined();
  });
});
