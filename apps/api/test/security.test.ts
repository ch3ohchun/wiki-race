import { SELF, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { isAnomalousResult } from "../src/anti-cheat";
import { getDailyLeaderboard, submitDailyResult } from "../src/daily";
import { checkRateLimit } from "../src/rate-limit";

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
  it("allows up to the limit then blocks", async () => {
    const key = `t-${crypto.randomUUID()}`;
    expect((await checkRateLimit(env, key, 3, 60_000)).allowed).toBe(true);
    expect((await checkRateLimit(env, key, 3, 60_000)).allowed).toBe(true);
    expect((await checkRateLimit(env, key, 3, 60_000)).allowed).toBe(true);
    expect((await checkRateLimit(env, key, 3, 60_000)).allowed).toBe(false);
  });

  it("resets in a new window and isolates keys", async () => {
    const key = `t-${crypto.randomUUID()}`;
    expect((await checkRateLimit(env, key, 1, 1000, 1000)).allowed).toBe(true);
    expect((await checkRateLimit(env, key, 1, 1000, 1000)).allowed).toBe(false);
    expect((await checkRateLimit(env, key, 1, 1000, 5000)).allowed).toBe(true); // new window
    expect((await checkRateLimit(env, `other-${key}`, 1, 1000, 1000)).allowed).toBe(true);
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
