import { SELF, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { collectOwnerStats, renderOwnerStats, statsKey } from "../src/owner-stats";
import { routeLimit } from "../src/rate-limit";

const BASE = "https://wikirace.test";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// A clock far from every other test's data, so the windows below hold only these games.
const NOW = Date.UTC(2099, 0, 15, 12, 0, 0);

async function seedGame(userId: string, mode: string, lang: string, at: number, result = "win"): Promise<string> {
  const matchId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO matches (id, mode, wiki_language, start_page_id, target_page_id, ruleset_version, status, started_at, finished_at) VALUES (?,?,?,?,?,?,?,?,?)",
    ).bind(matchId, mode, lang, 1, 2, "v1", "finished", at, at + 60_000),
    env.DB.prepare(
      "INSERT INTO match_players (match_id, user_id, steps, elapsed_ms, finished_at, result, is_ranked) VALUES (?,?,?,?,?,?,?)",
    ).bind(matchId, userId, 3, 60_000, at + 60_000, result, 0),
  ]);
  return matchId;
}

describe("the owner's player counts", () => {
  beforeAll(async () => {
    for (const id of ["stat-1", "stat-2", "stat-3", "stat-4"]) {
      await env.DB.prepare("INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?,?,?)")
        .bind(id, `Secret Name ${id}`, 0)
        .run();
    }
    await seedGame("stat-1", "solo", "en", NOW - 1 * HOUR);
    const daily = await seedGame("stat-1", "daily", "zh-tw", NOW - 2 * HOUR);
    await seedGame("stat-2", "solo", "en", NOW - 3 * HOUR, "dnf"); // gave up / timed out
    await seedGame("stat-3", "politics", "ja", NOW - 3 * DAY); // first played three days ago
    await seedGame("stat-4", "custom", "en", NOW - 10 * DAY); // outside the 7-day window

    // stat-1's Daily finish ranks today.
    const challengeId = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO challenges (id, challenge_date, start_concept_id, target_concept_id, status, published_at) VALUES (?,?,?,?,?,?)",
    )
      .bind(challengeId, "2099-01-15", "s", "t", "published", 0)
      .run();
    await env.DB.prepare(
      "INSERT INTO daily_results (id, challenge_id, wiki_language, user_id, match_id, steps, elapsed_ms, rank_eligible, submitted_at) VALUES (?,?,?,?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), challengeId, "zh-tw", "stat-1", daily, 3, 60_000, 1, NOW - 2 * HOUR)
      .run();
  });

  it("counts players and games by window, day, mode and language", async () => {
    const s = await collectOwnerStats(env, NOW);
    expect(s.last24h).toEqual({ players: 2, games: 3, finished: 2 });
    expect(s.last7d).toEqual({ players: 3, games: 4, finished: 3 });
    expect(s.allTime.players).toBeGreaterThanOrEqual(4);
    expect(s.lastGameAt).toBe(NOW - 1 * HOUR);

    expect(s.days).toHaveLength(14);
    expect(s.days[0]).toEqual({ day: "2099-01-15", players: 2, games: 3, finished: 2, newPlayers: 2 });
    expect(s.days[1]).toEqual({ day: "2099-01-14", players: 0, games: 0, finished: 0, newPlayers: 0 });
    expect(s.days[3]).toEqual({ day: "2099-01-12", players: 1, games: 1, finished: 1, newPlayers: 1 });

    expect(s.modes).toEqual([
      { mode: "solo", players: 2, games: 2, finished: 1 },
      expect.objectContaining({ games: 1 }),
      expect.objectContaining({ games: 1 }),
    ]);
    expect(s.modes.map((m) => m.mode).sort()).toEqual(["daily", "politics", "solo"]);
    expect(s.languages[0]).toEqual({ language: "en", players: 2, games: 2, finished: 1 });
    expect(s.dailies).toEqual([{ kind: "daily", language: "zh-tw", finishers: 1 }]);
  });

  it("shows only totals: no player's name or id is on the page", async () => {
    const html = renderOwnerStats(await collectOwnerStats(env, NOW));
    expect(html).toContain("WikiRace 玩家統計");
    expect(html).toContain("單人挑戰");
    expect(html).not.toMatch(/Secret Name|stat-[1-4]/);
  });

  it("opens only with the owner's key; any other key is a plain 404", async () => {
    const page = await SELF.fetch(`${BASE}/stats/${statsKey(env)}`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(page.headers.get("cache-control")).toBe("no-store");
    expect(page.headers.get("x-robots-tag")).toContain("noindex");
    expect(page.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(await page.text()).toContain("位玩家");

    for (const wrong of ["nope", `${statsKey(env)}x`, statsKey(env).slice(1)]) {
      const res = await SELF.fetch(`${BASE}/stats/${wrong}`);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("Not Found");
    }
    expect((await SELF.fetch(`${BASE}/stats/`)).status).toBe(404);
  });

  it("is rate limited strictly", () => {
    expect(routeLimit("GET", `/stats/${statsKey(env)}`)).toEqual({ tier: "strict", group: "stats" });
  });
});
