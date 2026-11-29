import { SELF, env, runInDurableObject } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { getDailyLeaderboard } from "../src/daily";
import { customDailyKey } from "../src/live";
import { statsKey } from "../src/owner-stats";
import { cleanDisplayName } from "../src/profile";
import { routeLimit } from "../src/rate-limit";
import type { RoomDO } from "../src/room-do";

/** The Custom Daily's secret key (the committed default in tests) — its endpoints are gated by it. */
const CUSTOM_KEY = customDailyKey(env);

const BASE = "https://wikirace.test";
const TARGET = 900; // the Politics article
const TODAY = new Date().toISOString().slice(0, 10);
const DAILY_LANG = "vi"; // a language no other test publishes today
// Invisible characters, built from code points so the source shows what they are.
const RLO = String.fromCodePoint(0x202e); // right-to-left override
const PDF = String.fromCodePoint(0x202c); // pop directional formatting
const ZWSP = String.fromCodePoint(0x200b); // zero-width space
const ZWJ = String.fromCodePoint(0x200d); // zero-width joiner
const SHY = String.fromCodePoint(0x00ad); // soft hyphen (format control, blank-looking)
const CGJ = String.fromCodePoint(0x034f); // combining grapheme joiner
const HFILL = String.fromCodePoint(0x3164); // Hangul filler (renders blank)

async function newSession(): Promise<{ cookie: string; userId: string }> {
  const res = await SELF.fetch(`${BASE}/api/session`);
  const cookie = (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
  const body = (await res.json()) as { user: { id: string } };
  return { cookie, userId: body.user.id };
}

async function seedUser(id: string, name = id): Promise<void> {
  await env.DB.prepare("INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?,?,?)")
    .bind(id, name, 0)
    .run();
}

/** A finished game: one matches row and the player's match_players row. */
async function seedGame(
  userId: string,
  game: { mode: string; lang: string; start: number; steps: number; ms: number; ranked?: boolean; at?: number },
): Promise<string> {
  const matchId = crypto.randomUUID();
  const at = game.at ?? Date.now();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO matches (id, mode, wiki_language, start_page_id, target_page_id, ruleset_version, status, started_at, finished_at) VALUES (?,?,?,?,?,?,?,?,?)",
    ).bind(matchId, game.mode, game.lang, game.start, TARGET, "v1", "finished", at - game.ms, at),
    env.DB.prepare(
      "INSERT INTO match_players (match_id, user_id, steps, elapsed_ms, finished_at, result, is_ranked) VALUES (?,?,?,?,?,?,?)",
    ).bind(matchId, userId, game.steps, game.ms, at, "win", game.ranked === false ? 0 : 1),
  ]);
  return matchId;
}

async function get(path: string, cookie?: string): Promise<Record<string, unknown>> {
  const res = await SELF.fetch(`${BASE}${path}`, cookie === undefined ? {} : { headers: { Cookie: cookie } });
  return (await res.json()) as Record<string, unknown>;
}

describe("Politics: only players from the same start are compared", () => {
  const START = 501;

  beforeAll(async () => {
    for (const id of ["pa", "pb", "pc", "pd", "pe", "pf", "pg"]) await seedUser(id);
    const pol = (start: number, steps: number, ms: number, extra: { ranked?: boolean; lang?: string } = {}) => ({
      mode: "politics",
      lang: extra.lang ?? "en",
      start,
      steps,
      ms,
      ranked: extra.ranked ?? true,
      at: Date.now() - 3_600_000,
    });
    await seedGame("pa", pol(START, 3, 50_000));
    await seedGame("pa", pol(START, 5, 20_000)); // pa's worse run: only their best counts
    await seedGame("pb", pol(START, 4, 70_000));
    await seedGame("pc", pol(START, 3, 40_000));
    await seedGame("pd", pol(START, 3, 90_000));
    await seedGame("pe", pol(START, 9, 30_000, { ranked: false })); // a chosen start / too fast
    await seedGame("pf", pol(502, 9, 30_000)); // another start
    await seedGame("pg", pol(START, 9, 30_000, { lang: "ja" })); // another language
  });

  it("ranks your run among the others' best runs from that start: steps, then time", async () => {
    const me = await newSession();
    await seedGame(me.userId, { mode: "politics", lang: "en", start: START, steps: 3, ms: 60_000 });
    // Others: pa 3/50s, pb 4/70s, pc 3/40s, pd 3/90s → you (3/60s) beat pb and pd.
    expect(await get("/api/politics/percentile?lang=en&steps=3", me.cookie)).toEqual({ percentile: 50, others: 4 });
  });

  it("says how many set out from a start before there are enough to rank against", async () => {
    const me = await newSession();
    await seedGame(me.userId, { mode: "politics", lang: "en", start: 502, steps: 2, ms: 30_000 });
    expect(await get("/api/politics/percentile?lang=en&steps=2", me.cookie)).toEqual({ percentile: null, others: 1 });

    const first = await newSession();
    await seedGame(first.userId, { mode: "politics", lang: "en", start: 777, steps: 2, ms: 30_000 });
    expect(await get("/api/politics/percentile?lang=en&steps=2", first.cookie)).toEqual({ percentile: null, others: 0 });
  });

  it("places nothing for an unranked run, a run it can't find, or a stranger", async () => {
    const me = await newSession();
    await seedGame(me.userId, { mode: "politics", lang: "en", start: START, steps: 3, ms: 60_000, ranked: false });
    expect(await get("/api/politics/percentile?lang=en&steps=3", me.cookie)).toEqual({ percentile: null, others: null });

    const other = await newSession();
    await seedGame(other.userId, { mode: "politics", lang: "en", start: START, steps: 3, ms: 60_000 });
    // The client's step count must match the game the server recorded.
    expect(await get("/api/politics/percentile?lang=en&steps=7", other.cookie)).toEqual({ percentile: null, others: null });
    expect(await get("/api/politics/percentile?lang=en&steps=3")).toEqual({ percentile: null, others: null });
  });
});

describe("Daily: today's rank and top 10", () => {
  let challengeId = "";

  async function seedDaily(userId: string, steps: number, ms: number, submittedAt: number, eligible = 1): Promise<string> {
    const matchId = await seedGame(userId, { mode: "daily", lang: DAILY_LANG, start: 1, steps, ms, at: submittedAt });
    await env.DB.prepare(
      "INSERT INTO daily_results (id, challenge_id, wiki_language, user_id, match_id, steps, elapsed_ms, rank_eligible, submitted_at) VALUES (?,?,?,?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), challengeId, DAILY_LANG, userId, matchId, steps, ms, eligible, submittedAt)
      .run();
    return matchId;
  }

  beforeAll(async () => {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO challenges (id, challenge_date, start_concept_id, target_concept_id, status, published_at) VALUES (?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), TODAY, "s", "t", "published", 0)
      .run();
    const row = await env.DB.prepare("SELECT id FROM challenges WHERE challenge_date = ?").bind(TODAY).first<{ id: string }>();
    challengeId = row!.id;
    await env.DB.prepare(
      "INSERT INTO challenge_localizations (id, challenge_id, wiki_language, start_page_id, target_page_id, ruleset_version, status) VALUES (?,?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), challengeId, DAILY_LANG, 1, TARGET, "v1", "active")
      .run();

    const t0 = Date.now() - 7_200_000;
    for (let i = 0; i < 12; i++) {
      await seedUser(`d${i}`, `Player ${i}`);
      // d0 is the best (2 steps); then 3 steps at growing times; d11 the slowest at 6 steps.
      await seedDaily(`d${i}`, i === 0 ? 2 : i === 11 ? 6 : 3, 30_000 + i * 1000, t0 + i);
    }
    await seedUser("cheat", "Cheat");
    await seedDaily("cheat", 1, 100, t0, 0); // flagged: never on the board
  });

  it("shows your rank among everyone, by your first finish, with the top 10", async () => {
    const me = await newSession();
    await SELF.fetch(`${BASE}/api/session/name`, {
      method: "POST",
      headers: { Cookie: me.cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "Marco" }),
    });
    await seedDaily(me.userId, 4, 80_000, Date.now() - 60_000);
    // A later run that isn't the stored best (so this run isn't the ranked one).
    await seedGame(me.userId, { mode: "daily", lang: DAILY_LANG, start: 1, steps: 3, ms: 31_500 });

    const standing = await get(`/api/daily/standing?lang=${DAILY_LANG}`, me.cookie);
    expect(standing.total).toBe(13);
    expect(standing.you).toEqual({ rank: 12, steps: 4, elapsedMs: 80_000, attempt: 1, thisRun: false });
    const top = standing.top as Array<{ rank: number; name: string; steps: number; you: boolean }>;
    expect(top).toHaveLength(10);
    expect(top[0]).toMatchObject({ rank: 1, name: "Player 0", steps: 2, you: false });
    expect(top.map((r) => r.name)).not.toContain("Cheat");
    expect(JSON.stringify(standing)).not.toMatch(/userId|"d\d+"/); // no ids leave the server

    // The percentile compares this replay (3 steps, 31.5s) with the others only:
    // it beats d2…d10 (3 steps, slower) and d11 (6 steps) = 10 of 12.
    expect(await get(`/api/daily/percentile?lang=${DAILY_LANG}&steps=3`, me.cookie)).toEqual({ percentile: 83 });
  });

  it("marks you on the board when you're in the top 10, under the name you chose", async () => {
    const me = await newSession();
    await SELF.fetch(`${BASE}/api/session/name`, {
      method: "POST",
      headers: { Cookie: me.cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "Swift" }),
    });
    await seedDaily(me.userId, 2, 20_000, Date.now());

    const standing = await get(`/api/daily/standing?lang=${DAILY_LANG}`, me.cookie);
    expect(standing.you).toEqual({ rank: 1, steps: 2, elapsedMs: 20_000, attempt: 1, thisRun: true });
    const top = standing.top as Array<{ name: string; you: boolean }>;
    expect(top[0]).toMatchObject({ name: "Swift", you: true });
  });

  it("answers an empty board for a language with no Daily today", async () => {
    expect(await get("/api/daily/standing?lang=xx")).toEqual({ total: 0, you: null, top: [] });
  });

  it("places no percentile for an anomalous run, a mismatched step count, or a stranger", async () => {
    // A finish flagged for an inhuman pace: no percentile, even with enough others today.
    const flagged = await newSession();
    await seedGame(flagged.userId, { mode: "daily", lang: DAILY_LANG, start: 1, steps: 3, ms: 31_000, ranked: false });
    expect(await get(`/api/daily/percentile?lang=${DAILY_LANG}&steps=3`, flagged.cookie)).toEqual({ percentile: null });

    // A good finisher, but the step count isn't the run the server recorded (stale/forged):
    // it must not fall back to a self-including, steps-only comparison.
    const me = await newSession();
    await seedGame(me.userId, { mode: "daily", lang: DAILY_LANG, start: 1, steps: 3, ms: 31_000 });
    expect(await get(`/api/daily/percentile?lang=${DAILY_LANG}&steps=7`, me.cookie)).toEqual({ percentile: null });

    // No session: nothing to place.
    expect(await get(`/api/daily/percentile?lang=${DAILY_LANG}&steps=3`)).toEqual({ percentile: null });
  });
});

describe("the name a player picks in their browser", () => {
  it("is cleaned up for a public board", () => {
    expect(cleanDisplayName("  Alice \n\t Wonder ")).toBe("Alice Wonder");
    expect(cleanDisplayName(`${RLO}evil${PDF}${ZWSP}`)).toBe("evil"); // no bidi tricks, no hidden characters
    expect(cleanDisplayName("Ａｌｉｃｅ")).toBe("Alice"); // full-width folded
    expect(cleanDisplayName(`👩${ZWJ}💻 dev`)).toBe(`👩${ZWJ}💻 dev`); // emoji sequences kept
    expect(cleanDisplayName("x".repeat(40))).toBe("x".repeat(24));
    expect(cleanDisplayName(` ${ZWSP} `)).toBeNull();
    // Blank-looking characters beyond the zero-width space are stripped too: a
    // soft hyphen (a format control), the combining grapheme joiner, Hangul fillers.
    expect(cleanDisplayName(`${SHY}${SHY}${SHY}`)).toBeNull();
    expect(cleanDisplayName(`${CGJ}${HFILL}`)).toBeNull();
    expect(cleanDisplayName(`a${SHY}${HFILL}b`)).toBe("ab");
    expect(cleanDisplayName(42)).toBeNull();
  });

  it("is saved for the player's results, and needs their session", async () => {
    const stranger = await SELF.fetch(`${BASE}/api/session/name`, {
      method: "POST",
      body: JSON.stringify({ name: "Nobody" }),
    });
    expect(stranger.status).toBe(401);

    const me = await newSession();
    const post = (body: string) =>
      SELF.fetch(`${BASE}/api/session/name`, {
        method: "POST",
        headers: { Cookie: me.cookie, "content-type": "application/json" },
        body,
      });
    const ok = await post(JSON.stringify({ name: `  小明 ${RLO} ` }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ name: "小明" });
    const row = await env.DB.prepare("SELECT display_name FROM users WHERE id = ?")
      .bind(me.userId)
      .first<{ display_name: string }>();
    expect(row?.display_name).toBe("小明");

    expect((await post(JSON.stringify({ name: "   " }))).status).toBe(400);
    expect((await post("not json")).status).toBe(400);
    expect((await post(JSON.stringify({ name: "x".repeat(2000) }))).status).toBe(400);
  });

  it("is rate limited like creating things", () => {
    expect(routeLimit("POST", "/api/session/name")).toEqual({ tier: "normal", group: "name" });
  });
});

describe("which Politics games are ranked", () => {
  const graph: Record<number, number[]> = { 1: [2], 2: [TARGET], [TARGET]: [] };

  async function play(room: string, user: string, challenge: Record<string, unknown>, ageMs: number) {
    await seedUser(user);
    const stub = env.ROOM.get(env.ROOM.idFromName(room));
    await runInDurableObject(stub, async (instance) => {
      (instance as unknown as RoomDO).setLinkLoader(async (pageId) => graph[pageId] ?? []);
    });
    await stub.fetch(
      new Request(`https://room/${room}/live/start`, {
        method: "POST",
        body: JSON.stringify({
          userId: user,
          displayName: user,
          challenge: { challengeId: null, startPageId: 1, targetPageId: TARGET, wikiLanguage: "en", rulesetVersion: "v1", mode: "politics", ...challenge },
        }),
      }),
    );
    await runInDurableObject(stub, async (instance, state) => {
      // Pretend the game started `ageMs` ago, so the pace check sees a real game.
      const match = (await state.storage.get<{ startedAt: number }>("match"))!;
      await state.storage.put("match", { ...match, startedAt: Date.now() - ageMs });
      const room = instance as unknown as RoomDO;
      await room.handleNavigate(user, { actionId: "a1", fromPageId: 1, toPageId: 2, serverTime: Date.now() });
      await room.handleNavigate(user, { actionId: "a2", fromPageId: 2, toPageId: TARGET, serverTime: Date.now() });
    });
    const row = await env.DB.prepare("SELECT is_ranked FROM match_players WHERE user_id = ?")
      .bind(user)
      .first<{ is_ranked: number }>();
    return row?.is_ranked;
  }

  it("a drawn start, played at a human pace", async () => {
    expect(await play("rank-a", "rank-a", { ranked: true }, 40_000)).toBe(1);
  });

  it("not a chosen start, nor a superhuman pace", async () => {
    expect(await play("rank-b", "rank-b", {}, 40_000)).toBe(0);
    expect(await play("rank-c", "rank-c", { ranked: true }, 0)).toBe(0);
  });
});

describe("Custom Daily: the same rank and top 10 as the Daily, for its own race", () => {
  const LANG = "id"; // a language no other test publishes a Custom Daily in today
  let challengeId = "";

  async function seedCustom(userId: string, steps: number, ms: number, at: number): Promise<void> {
    const matchId = await seedGame(userId, { mode: "custom", lang: LANG, start: 11, steps, ms, at });
    await env.DB.prepare(
      "INSERT INTO daily_results (id, challenge_id, wiki_language, user_id, match_id, steps, elapsed_ms, rank_eligible, submitted_at) VALUES (?,?,?,?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), challengeId, LANG, userId, matchId, steps, ms, 1, at)
      .run();
  }

  beforeAll(async () => {
    // Today's Custom Daily: its own challenge row (kind 'custom') beside the Daily's.
    await env.DB.prepare(
      "INSERT OR IGNORE INTO challenges (id, challenge_date, start_concept_id, target_concept_id, kind, status, published_at) VALUES (?,?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), TODAY, "嬰兒", "Politics", "custom", "published", 0)
      .run();
    const row = await env.DB.prepare("SELECT id FROM challenges WHERE challenge_date = ? AND kind = 'custom'")
      .bind(TODAY)
      .first<{ id: string }>();
    challengeId = row!.id;
    await env.DB.prepare(
      "INSERT OR IGNORE INTO challenge_localizations (id, challenge_id, wiki_language, start_page_id, target_page_id, ruleset_version, status) VALUES (?,?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), challengeId, LANG, 11, TARGET, "v1", "active")
      .run();
    const t0 = Date.now() - 3_600_000;
    const runs: Array<[string, number, number]> = [
      ["c0", 3, 40_000],
      ["c1", 4, 30_000],
      ["c2", 4, 50_000],
      ["c3", 6, 20_000],
    ];
    for (const [id, steps, ms] of runs) {
      await seedUser(id, `Custom ${id}`);
      await seedCustom(id, steps, ms, t0);
    }
    // A regular Daily player in the same language: a different race, never on this board.
    await seedUser("daily-only", "Daily Only");
    await seedGame("daily-only", { mode: "daily", lang: LANG, start: 1, steps: 1, ms: 5_000 });
  });

  it("ranks your first finish among today's Custom Daily players, with the top 10", async () => {
    const me = await newSession();
    await SELF.fetch(`${BASE}/api/session/name`, {
      method: "POST",
      headers: { Cookie: me.cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "Kai" }),
    });
    await seedCustom(me.userId, 4, 45_000, Date.now());

    const standing = await get(`/api/custom/standing?lang=${LANG}&key=${CUSTOM_KEY}`, me.cookie);
    // c0 (3 steps) and c1 (4 steps, faster) are ahead of you.
    expect(standing.you).toEqual({ rank: 3, steps: 4, elapsedMs: 45_000, attempt: 1, thisRun: true });
    expect(standing.total).toBe(5);
    const top = standing.top as Array<{ rank: number; name: string; you: boolean }>;
    expect(top.map((r) => r.name)).toEqual(["Custom c0", "Custom c1", "Kai", "Custom c2", "Custom c3"]);
    expect(top[2]).toMatchObject({ rank: 3, you: true });

    // The percentile is against the others only, time breaking the tie: you beat c2 and c3.
    expect(await get(`/api/custom/percentile?lang=${LANG}&steps=4&key=${CUSTOM_KEY}`, me.cookie)).toEqual({
      percentile: 50,
    });
  });

  it("answers an empty board where there's no Custom Daily", async () => {
    expect(await get(`/api/custom/standing?lang=xx&key=${CUSTOM_KEY}`)).toEqual({ total: 0, you: null, top: [] });
  });

  it("404s every custom endpoint without the key — the mode stays unlisted", async () => {
    // Reads are gated too: without the key they must not confirm the mode exists,
    // and /standing & /percentile must not publish the day's pick (see live.ts).
    for (const path of [
      `/api/custom/standing?lang=${LANG}`,
      `/api/custom/percentile?lang=${LANG}&steps=4`,
      `/api/custom/leaderboard?lang=${LANG}`,
      `/api/custom/path?lang=${LANG}&userId=x`,
      `/api/custom/standing?lang=${LANG}&key=nope`,
    ]) {
      const res = await SELF.fetch(`${BASE}${path}`);
      expect(res.status, path).toBe(404);
    }
  });
});

describe("Daily: your rank agrees with the board on a full tie", () => {
  const LANG = "ru"; // a language no other test publishes a Daily in today
  let challengeId = "";

  async function seedTied(userId: string, at: number): Promise<void> {
    const matchId = await seedGame(userId, { mode: "daily", lang: LANG, start: 1, steps: 4, ms: 50_000, at });
    await env.DB.prepare(
      "INSERT INTO daily_results (id, challenge_id, wiki_language, user_id, match_id, steps, elapsed_ms, rank_eligible, submitted_at) VALUES (?,?,?,?,?,?,?,1,?)",
    )
      .bind(crypto.randomUUID(), challengeId, LANG, userId, matchId, 4, 50_000, at)
      .run();
  }

  beforeAll(async () => {
    // Reuse (or create) today's one 'daily' challenge — a second row for the same
    // (date, kind) is forbidden — and add a localization in a fresh language.
    await env.DB.prepare(
      "INSERT OR IGNORE INTO challenges (id, challenge_date, start_concept_id, target_concept_id, status, published_at) VALUES (?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), TODAY, "s", "t", "published", 0)
      .run();
    const row = await env.DB.prepare("SELECT id FROM challenges WHERE challenge_date = ? AND kind = 'daily'")
      .bind(TODAY)
      .first<{ id: string }>();
    challengeId = row!.id;
    await env.DB.prepare(
      "INSERT OR IGNORE INTO challenge_localizations (id, challenge_id, wiki_language, start_page_id, target_page_id, ruleset_version, status) VALUES (?,?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), challengeId, LANG, 1, TARGET, "v1", "active")
      .run();
  });

  it("a tie on steps, time and submit time still gives you the exact spot you're listed at", async () => {
    // Three players identical on every sort key: a stable final key (the user id)
    // must order the board and your rank the SAME way, or #2 and #3 disagree.
    const at = Date.now() - 100_000;
    const me = await newSession();
    await seedUser("tie-a");
    await seedUser("tie-b");
    await seedTied("tie-a", at);
    await seedTied("tie-b", at);
    await seedTied(me.userId, at);

    const standing = await get(`/api/daily/standing?lang=${LANG}`, me.cookie);
    expect(standing.total).toBe(3);
    const top = standing.top as Array<{ rank: number; you: boolean }>;
    const listedAt = top.findIndex((r) => r.you);
    expect(listedAt).toBeGreaterThanOrEqual(0);
    const you = standing.you as { rank: number };
    expect(you.rank).toBe(listedAt + 1); // your rank == where the board lists you
    expect(you.rank).toBe(top[listedAt]!.rank);
  });
});

describe("Daily percentile needs enough others before it places you", () => {
  const LANG = "pt"; // a language no other test publishes a Daily in today
  let challengeId = "";

  async function seedDaily(userId: string, steps: number, ms: number): Promise<void> {
    const matchId = await seedGame(userId, { mode: "daily", lang: LANG, start: 1, steps, ms });
    await env.DB.prepare(
      "INSERT INTO daily_results (id, challenge_id, wiki_language, user_id, match_id, steps, elapsed_ms, rank_eligible, submitted_at) VALUES (?,?,?,?,?,?,?,1,?)",
    )
      .bind(crypto.randomUUID(), challengeId, LANG, userId, matchId, steps, ms, Date.now())
      .run();
  }

  beforeAll(async () => {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO challenges (id, challenge_date, start_concept_id, target_concept_id, status, published_at) VALUES (?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), TODAY, "s", "t", "published", 0)
      .run();
    const row = await env.DB.prepare("SELECT id FROM challenges WHERE challenge_date = ? AND kind = 'daily'")
      .bind(TODAY)
      .first<{ id: string }>();
    challengeId = row!.id;
    await env.DB.prepare(
      "INSERT OR IGNORE INTO challenge_localizations (id, challenge_id, wiki_language, start_page_id, target_page_id, ruleset_version, status) VALUES (?,?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), challengeId, LANG, 1, TARGET, "v1", "active")
      .run();
  });

  it("stays null until three OTHER ranked players exist (self excluded)", async () => {
    const me = await newSession();
    await seedDaily(me.userId, 3, 50_000); // your own ranked run (also your lastRun)
    await seedUser("pb1");
    await seedUser("pb2");
    await seedUser("pb3");
    await seedDaily("pb1", 4, 40_000);
    await seedDaily("pb2", 5, 40_000);
    // Two others: below MIN_SAMPLE, nothing to place against.
    expect(await get(`/api/daily/percentile?lang=${LANG}&steps=3`, me.cookie)).toEqual({ percentile: null });
    // A third other tips it over: you (3 steps) beat all three.
    await seedDaily("pb3", 6, 40_000);
    expect(await get(`/api/daily/percentile?lang=${LANG}&steps=3`, me.cookie)).toEqual({ percentile: 100 });
  });
});

describe("the owner's browsers are one player on every board", () => {
  const LANG = "ow"; // a language code of this block's own
  let challengeId = "";

  /** Another browser of the owner's: naming it after the owner takes the stats key (see profile.ts). */
  async function ownerSession(): Promise<{ cookie: string; userId: string }> {
    const browser = await newSession();
    const res = await SELF.fetch(`${BASE}/api/session/name?key=${statsKey(env)}`, {
      method: "POST",
      headers: { Cookie: browser.cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "ch3ohchun" }),
    });
    expect(res.status).toBe(200);
    return browser;
  }

  async function seedDaily(userId: string, steps: number, ms: number, at: number): Promise<void> {
    const matchId = await seedGame(userId, { mode: "daily", lang: LANG, start: 1, steps, ms, at });
    await env.DB.prepare(
      "INSERT INTO daily_results (id, challenge_id, wiki_language, user_id, match_id, steps, elapsed_ms, rank_eligible, submitted_at) VALUES (?,?,?,?,?,?,?,1,?)",
    )
      .bind(crypto.randomUUID(), challengeId, LANG, userId, matchId, steps, ms, at)
      .run();
  }

  beforeAll(async () => {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO challenges (id, challenge_date, start_concept_id, target_concept_id, status, published_at) VALUES (?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), TODAY, "s", "t", "published", 0)
      .run();
    const row = await env.DB.prepare("SELECT id FROM challenges WHERE challenge_date = ? AND kind = 'daily'")
      .bind(TODAY)
      .first<{ id: string }>();
    challengeId = row!.id;
    await env.DB.prepare(
      "INSERT OR IGNORE INTO challenge_localizations (id, challenge_id, wiki_language, start_page_id, target_page_id, ruleset_version, status) VALUES (?,?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), challengeId, LANG, 1, TARGET, "v1", "active")
      .run();
    await seedUser("own-a", "ch3ohchun");
    await seedUser("own-b", "Ch3ohchun"); // the owner on another browser: the name in any case
    for (const id of ["ox1", "ox2", "ox3"]) await seedUser(id, `Rival ${id}`);
  });

  it("Daily: only the owner's best run is on the board, in the count and in the percentile", async () => {
    const t0 = Date.now() - 3_600_000;
    await seedDaily("own-a", 2, 60_000, t0); // the owner's best
    await seedDaily("own-b", 3, 30_000, t0 + 1); // the owner's other browser: off the board
    await seedDaily("ox1", 3, 40_000, t0 + 2);
    await seedDaily("ox2", 5, 30_000, t0 + 3);
    const board = await getDailyLeaderboard(env, challengeId, LANG);
    expect(board.map((e) => e.displayName)).toEqual(["ch3ohchun", "Rival ox1", "Rival ox2"]);

    // A player the owner's second browser would have pushed down a place.
    const me = await newSession();
    await seedDaily(me.userId, 3, 45_000, Date.now() - 60_000);
    const standing = await get(`/api/daily/standing?lang=${LANG}`, me.cookie);
    expect(standing.total).toBe(4);
    expect(standing.you).toMatchObject({ rank: 3, steps: 3, elapsedMs: 45_000 });
    // The others' best runs: ch3ohchun 2 steps, ox1 3 steps faster, ox2 5 steps → you beat ox2 only.
    expect(await get(`/api/daily/percentile?lang=${LANG}&steps=3`, me.cookie)).toEqual({ percentile: 33 });
  });

  it("Daily: each of the owner's browsers takes the owner's best as its own, and is never compared with it", async () => {
    const owner = await ownerSession();
    await seedDaily(owner.userId, 4, 20_000, Date.now() - 30_000); // a third browser, its run worse than own-a's
    const standing = await get(`/api/daily/standing?lang=${LANG}`, owner.cookie);
    expect(standing.total).toBe(4);
    expect(standing.you).toEqual({ rank: 1, steps: 2, elapsedMs: 60_000, attempt: 1, thisRun: false });
    const top = standing.top as Array<{ name: string; you: boolean }>;
    expect(top.filter((r) => r.you)).toEqual([expect.objectContaining({ name: "ch3ohchun" })]);
    // Compared with everyone else: ox1 (3), the player above (3), ox2 (5) → this 4-step run beats ox2.
    expect(await get(`/api/daily/percentile?lang=${LANG}&steps=4`, owner.cookie)).toEqual({ percentile: 33 });
  });

  it("a Solo race: the owner's browsers set out, arrive and rank as one", async () => {
    const race = { mode: "solo", lang: LANG, start: 801 };
    const t0 = Date.now() - 3_600_000;
    await seedGame("own-a", { ...race, steps: 5, ms: 60_000, at: t0 });
    await seedGame("own-b", { ...race, steps: 4, ms: 80_000, at: t0 + 1000 }); // the owner's best, their 2nd finish
    await seedGame("ox1", { ...race, steps: 4, ms: 70_000, at: t0 + 2000 });
    const path = `/api/solo/standing?lang=${LANG}&from=801&to=${TARGET}`;

    const stranger = await get(path);
    expect(stranger).toMatchObject({ tried: 2, total: 2, you: null });
    expect((stranger.top as Array<{ name: string }>).map((r) => r.name)).toEqual(["Rival ox1", "Ch3ohchun"]);

    const owner = await ownerSession(); // a browser of the owner's that never raced it
    const mine = await get(path, owner.cookie);
    expect(mine.you).toMatchObject({ rank: 2, steps: 4, elapsedMs: 80_000, attempt: 2 });
    expect((mine.top as Array<{ you: boolean }>).map((r) => r.you)).toEqual([false, true]);
  });

  it("Politics: the owner counts once among the others, and never against their own runs", async () => {
    const START = 503;
    const pol = (steps: number, ms: number, at = Date.now() - 3_600_000) => ({
      mode: "politics",
      lang: LANG,
      start: START,
      steps,
      ms,
      at,
    });
    await seedGame("own-a", pol(3, 50_000));
    await seedGame("own-b", pol(5, 20_000));
    await seedGame("ox1", pol(4, 70_000));
    await seedGame("ox2", pol(3, 40_000));
    await seedGame("ox3", pol(6, 30_000));

    const me = await newSession();
    await seedGame(me.userId, pol(3, 60_000, Date.now()));
    // The owner's best (3/50s), ox1 4/70s, ox2 3/40s, ox3 6/30s → you (3/60s) beat ox1 and ox3.
    expect(await get(`/api/politics/percentile?lang=${LANG}&steps=3`, me.cookie)).toEqual({ percentile: 50, others: 4 });

    const owner = await ownerSession();
    await seedGame(owner.userId, pol(4, 10_000, Date.now()));
    // ox1, ox2, ox3 and the player above — none of the owner's browsers → 4/10s beats ox1 and ox3.
    expect(await get(`/api/politics/percentile?lang=${LANG}&steps=4`, owner.cookie)).toEqual({
      percentile: 50,
      others: 4,
    });
  });
});
