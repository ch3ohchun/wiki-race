import { SELF, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import { OWNER_PLAYER, isOwnerName, ownerNames, playerOf } from "../src/owner";
import { collectOwnerStats, renderOwnerStats, statsKey } from "../src/owner-stats";
import { routeLimit } from "../src/rate-limit";

const BASE = "https://wikirace.test";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// A clock far from every other test's data, so the windows below hold only these games.
const NOW = Date.UTC(2099, 0, 15, 12, 0, 0);

async function seedGame(
  userId: string,
  mode: string,
  lang: string,
  at: number,
  { result = "win", steps = 3 }: { result?: string; steps?: number } = {},
): Promise<string> {
  const matchId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO matches (id, mode, wiki_language, start_page_id, target_page_id, ruleset_version, status, started_at, finished_at) VALUES (?,?,?,?,?,?,?,?,?)",
    ).bind(matchId, mode, lang, 1, 2, "v1", "finished", at, at + 60_000),
    env.DB.prepare(
      "INSERT INTO match_players (match_id, user_id, steps, elapsed_ms, finished_at, result, is_ranked) VALUES (?,?,?,?,?,?,?)",
    ).bind(matchId, userId, steps, 60_000, at + 60_000, result, 0),
  ]);
  return matchId;
}

async function seedDailyFinish(challengeId: string, userId: string, matchId: string): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO daily_results (id, challenge_id, wiki_language, user_id, match_id, steps, elapsed_ms, rank_eligible, submitted_at) VALUES (?,?,?,?,?,?,?,?,?)",
  )
    .bind(crypto.randomUUID(), challengeId, "zh-tw", userId, matchId, 3, 60_000, 1, NOW - 2 * HOUR)
    .run();
}

describe("the owner's player counts", () => {
  beforeAll(async () => {
    const users: Array<[string, string]> = [
      ["stat-1", "Player One"],
      ["stat-2", "Player Two"],
      ["stat-3", "Player Three"],
      ["stat-4", "Player Four"],
      ["own-1", "ch3ohchun"], // the owner, on two browsers (any case)
      ["own-2", "CH3OHCHUN"],
    ];
    for (const [id, name] of users) {
      await env.DB.prepare("INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?,?,?)")
        .bind(id, name, 0)
        .run();
    }
    await seedGame("stat-1", "solo", "en", NOW - 1 * HOUR);
    const daily = await seedGame("stat-1", "daily", "zh-tw", NOW - 2 * HOUR);
    await seedGame("stat-2", "solo", "en", NOW - 3 * HOUR, { result: "dnf", steps: 0 }); // opened, never clicked
    await seedGame("stat-3", "politics", "ja", NOW - 3 * DAY); // first played three days ago
    await seedGame("stat-4", "custom", "en", NOW - 10 * DAY); // outside the 7-day window
    // The owner's own games: never in the players' numbers.
    await seedGame("own-1", "solo", "en", NOW - 30 * 60_000);
    const ownDaily = await seedGame("own-1", "daily", "zh-tw", NOW - 4 * HOUR);
    await seedGame("own-2", "politics", "en", NOW - 2 * DAY, { result: "dnf", steps: 0 });

    // Today's Daily: stat-1 and the owner both finished; only stat-1 is counted.
    const challengeId = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO challenges (id, challenge_date, start_concept_id, target_concept_id, status, published_at) VALUES (?,?,?,?,?,?)",
    )
      .bind(challengeId, "2099-01-15", "s", "t", "published", 0)
      .run();
    await seedDailyFinish(challengeId, "stat-1", daily);
    await seedDailyFinish(challengeId, "own-1", ownDaily);
  });

  it("counts other people's players and games by window, day, mode and language", async () => {
    const s = await collectOwnerStats(env, NOW);
    expect(s.last24h).toEqual({ players: 2, movers: 1, games: 3, finished: 2 });
    expect(s.last7d).toEqual({ players: 3, movers: 2, games: 4, finished: 3 });
    expect(s.allTime.players).toBeGreaterThanOrEqual(4);
    expect(s.lastGameAt).toBe(NOW - 1 * HOUR); // the owner's game 30 minutes ago isn't "the last game"

    expect(s.days).toHaveLength(14);
    expect(s.days[0]).toEqual({ day: "2099-01-15", players: 2, movers: 1, games: 3, finished: 2, newPlayers: 2 });
    expect(s.days[1]).toEqual({ day: "2099-01-14", players: 0, movers: 0, games: 0, finished: 0, newPlayers: 0 });
    expect(s.days[3]).toEqual({ day: "2099-01-12", players: 1, movers: 1, games: 1, finished: 1, newPlayers: 1 });

    expect(s.modes[0]).toEqual({ mode: "solo", players: 2, movers: 1, games: 2, finished: 1 });
    expect(s.modes.map((m) => m.mode).sort()).toEqual(["daily", "politics", "solo"]);
    expect(s.languages[0]).toEqual({ language: "en", players: 2, movers: 1, games: 2, finished: 1 });
    expect(s.dailies).toEqual([{ kind: "daily", language: "zh-tw", finishers: 1 }]);
  });

  it("counts the owner's browsers apart, whatever the case of the name", async () => {
    const s = await collectOwnerStats(env, NOW);
    expect(s.owner).toEqual({
      names: ["ch3ohchun"],
      players: 2,
      movers: 1,
      games: 3,
      finished: 2,
      lastGameAt: NOW - 30 * 60_000,
    });
  });

  it("lists the most active browsers of the week by name, the owner's left out", async () => {
    const s = await collectOwnerStats(env, NOW);
    expect(s.active.map((a) => a.name)).toEqual(["Player One", "Player Two", "Player Three"]);
    expect(s.active[0]).toEqual({
      name: "Player One",
      games: 2,
      finished: 2,
      firstAt: NOW - 2 * HOUR,
      lastAt: NOW - 1 * HOUR,
    });
  });

  it("shows names but never an id", async () => {
    const html = renderOwnerStats(await collectOwnerStats(env, NOW));
    expect(html).toContain("WikiRace 玩家統計");
    expect(html).toContain("你自己（ch3ohchun）");
    expect(html).toContain("2 個瀏覽器 · 3 場遊戲");
    expect(html).toContain("Player One");
    expect(html).toContain("其中 1 位點過連結");
    expect(html).not.toMatch(/stat-[1-4]|own-[12]/);
    // Days list back to the oldest game in the window (01-05, gaps kept), not the empty days before it.
    expect(html).toContain(">01-11<");
    expect(html).toContain(">01-05<");
    expect(html).not.toContain(">01-04<");
  });

  it("takes the owner's names from STATS_OWNER_NAMES", () => {
    expect(ownerNames({} as Env)).toEqual(["ch3ohchun"]);
    expect(ownerNames({ STATS_OWNER_NAMES: " Alice, BOB ,," } as Env)).toEqual(["alice", "bob"]);
    expect(ownerNames({ STATS_OWNER_NAMES: " , " } as Env)).toEqual(["ch3ohchun"]);
  });

  it("matches owner names by an ASCII fold, the same one the stats SQL's LOWER() uses", () => {
    expect(isOwnerName({} as Env, "CH3OHCHUN")).toBe(true);
    expect(isOwnerName({} as Env, "ch3ohchun")).toBe(true);
    expect(isOwnerName({} as Env, "someone else")).toBe(false);
    // A configured non-ASCII name matches its exact-case browser — SQLite can't
    // fold the É, so JS mustn't either, or the two sides would disagree.
    expect(isOwnerName({ STATS_OWNER_NAMES: "CAFÉ" } as Env, "CAFÉ")).toBe(true);
    expect(isOwnerName({ STATS_OWNER_NAMES: "CAFÉ" } as Env, "café")).toBe(false);
  });

  it("makes every browser of the owner's one player, and anyone else's browser its own", () => {
    expect(playerOf({} as Env, { id: "browser-1", displayName: "ch3ohchun" })).toBe(OWNER_PLAYER);
    expect(playerOf({} as Env, { id: "browser-2", displayName: "CH3OHCHUN" })).toBe(OWNER_PLAYER);
    expect(playerOf({} as Env, { id: "browser-3", displayName: "Guest1234" })).toBe("browser-3");
  });

  it("the stats SQL buckets a non-ASCII owner browser (LOWER agrees with the fold)", async () => {
    await env.DB.prepare("INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?,?,?)")
      .bind("own-cafe", "CAFÉ", 0)
      .run();
    await seedGame("own-cafe", "solo", "en", NOW - 100 * DAY); // far outside every window
    // Configured as CAFÉ, that browser is the owner's: before the fix JS folded
    // the É (→ "café") while SQL did not (→ "cafÉ"), so it counted as a stranger.
    const s = await collectOwnerStats({ ...env, STATS_OWNER_NAMES: "CAFÉ" } as unknown as Env, NOW);
    expect(s.owner.games).toBeGreaterThanOrEqual(1);
  });

  it("reserves the owner's names: a stranger is refused, the key-holder is not", async () => {
    const session = await SELF.fetch(`${BASE}/api/session`);
    const cookie = (session.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
    const setName = (name: string, query = "") =>
      SELF.fetch(`${BASE}/api/session/name${query}`, {
        method: "POST",
        headers: { Cookie: cookie, "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
    expect((await setName("ch3ohchun")).status).toBe(403); // can't take the owner's name
    expect((await setName("CH3OHCHUN")).status).toBe(403); // nor a cased variant of it
    expect((await setName("ch3ohchun", `?key=${statsKey(env)}`)).status).toBe(200); // the owner can, with the key
    expect((await setName("Someone Else")).status).toBe(200); // any other name is fine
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
