import { SELF, env } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { type BoatRace, DOCK_CREW, FLEET_SIZE, type Launcher, MAX_AT_SEA_MS, fleet, raceKey } from "../src/boats";

const NOW = Date.UTC(2026, 10, 24, 12, 0, 0);

/** A launcher that puts out races (start s, target s+1) numbered from `first`, counting its calls. */
function launcherFrom(first: number) {
  let next = first;
  const calls: Array<{ count: number; used: string[] }> = [];
  const launch: Launcher = async (_language, count, used) => {
    calls.push({ count, used: [...used] });
    const races: BoatRace[] = [];
    for (let i = 0; i < count; i += 1) {
      races.push({ startPageId: next, targetPageId: next + 1, startTitle: `S${next}`, targetTitle: `T${next + 1}` });
      next += 2;
    }
    return races;
  };
  return { launch, calls };
}

async function seedUser(id: string, name = id): Promise<void> {
  await env.DB.prepare("INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?,?,?)")
    .bind(id, name, 0)
    .run();
}

/** One game of a race: reached the target (ms set) or not (ms null). */
async function seedGame(
  userId: string,
  game: { lang: string; from: number; to: number; mode?: string; steps: number; ms: number | null; at: number },
): Promise<void> {
  const matchId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO matches (id, mode, wiki_language, start_page_id, target_page_id, ruleset_version, status, started_at, finished_at) VALUES (?,?,?,?,?,?,?,?,?)",
    ).bind(matchId, game.mode ?? "boat", game.lang, game.from, game.to, "v1", "finished", game.at - 60_000, game.at),
    env.DB.prepare(
      "INSERT INTO match_players (match_id, user_id, steps, elapsed_ms, finished_at, result, is_ranked) VALUES (?,?,?,?,?,?,?)",
    ).bind(matchId, userId, game.steps, game.ms, game.ms === null ? null : game.at, game.ms === null ? "dnf" : "win", 0),
  ]);
}

beforeAll(async () => {
  for (const id of ["ua", "ub", "uc", "ud", "ue", "uf"]) await seedUser(id, `Name-${id}`);
});

// D1 is shared by the tests of a file: each test sails in its own language code.
describe("the Solo page's sea", () => {
  it("puts out a full fleet on an empty sea, nobody aboard yet", async () => {
    const { launch, calls } = launcherFrom(1000);
    const sea = await fleet(env, "b1", null, NOW, launch);
    expect(sea.needed).toBe(DOCK_CREW);
    expect(sea.boats).toHaveLength(FLEET_SIZE);
    expect(sea.boats[0]).toEqual({
      from: 1000,
      to: 1001,
      startTitle: "S1000",
      targetTitle: "T1001",
      tried: 0,
      docked: 0,
      bestSteps: null,
      you: null,
    });
    expect(calls).toEqual([{ count: FLEET_SIZE, used: [] }]);
    expect(sea.harbor).toEqual([]);
    // Full now: the next look puts out nothing.
    await fleet(env, "b1", null, NOW, launch);
    expect(calls).toHaveLength(1);
  });

  it("counts who set out and who arrived at a human pace, in every mode a race is its two pages", async () => {
    const { launch } = launcherFrom(2000);
    await fleet(env, "b2", null, NOW, launch);
    const race = { lang: "b2", from: 2002, to: 2003 }; // the second boat
    await seedGame("ua", { ...race, steps: 4, ms: 60_000, at: NOW - 5000 });
    await seedGame("ub", { ...race, mode: "solo", steps: 3, ms: 50_000, at: NOW - 4000 });
    await seedGame("ub", { ...race, mode: "pick", steps: 5, ms: 40_000, at: NOW - 3500 }); // one player, counted once
    await seedGame("uc", { ...race, mode: "challenge", steps: 7, ms: null, at: NOW - 3000 }); // gave up: tried
    await seedGame("ud", { ...race, steps: 2, ms: 200, at: NOW - 2000 }); // too fast to count: tried
    await seedGame("ue", { ...race, mode: "daily", steps: 1, ms: 30_000, at: NOW - 1000 }); // not a Solo-like game
    const sea = await fleet(env, "b2", "uc", NOW, launch);
    // The boat closest to docking comes first.
    expect(sea.boats[0]).toMatchObject({ from: 2002, to: 2003, tried: 4, docked: 2, bestSteps: 3, you: "tried" });
    expect(sea.boats.slice(1).every((b) => b.docked === 0)).toBe(true);
  });

  it("docks a boat when its third player arrives: off to the harbor with its crew, and another is put out", async () => {
    const { launch, calls } = launcherFrom(3000);
    await fleet(env, "b3", null, NOW, launch);
    const race = { lang: "b3", from: 3004, to: 3005 };
    await seedGame("ub", { ...race, steps: 5, ms: 70_000, at: NOW - 3000 });
    await seedGame("ua", { ...race, steps: 4, ms: 60_000, at: NOW - 2000 });
    await seedGame("ub", { ...race, steps: 3, ms: 65_000, at: NOW - 1500 }); // ub's better replay
    await seedGame("uf", { ...race, steps: 6, ms: 90_000, at: NOW - 1000 });
    const sea = await fleet(env, "b3", "ua", NOW + 1, launch);
    expect(sea.boats.some((b) => b.from === 3004)).toBe(false);
    expect(sea.boats).toHaveLength(FLEET_SIZE);
    expect(calls.at(-1)).toMatchObject({ count: 1 });
    expect(calls.at(-1)!.used).toContain(raceKey(3004, 3005));
    expect(sea.harbor).toEqual([
      {
        from: 3004,
        to: 3005,
        startTitle: "S3004",
        targetTitle: "T3005",
        dockedAt: NOW + 1,
        bestSteps: 3,
        crew: ["Name-ub", "Name-ua", "Name-uf"],
      },
    ]);
  });

  it("brings a boat back after a week at sea, and never puts the same race out twice", async () => {
    await env.DB.prepare(
      "INSERT INTO boats (id, wiki_language, start_page_id, target_page_id, start_title, target_title, launched_at) VALUES (?,?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), "b4", 4000, 4001, "Old", "Boat", NOW - MAX_AT_SEA_MS - 1)
      .run();
    // A launcher that offers the old race again first: it isn't put out.
    const offers = vi.fn<Launcher>(async (_l, count) =>
      [{ startPageId: 4000, targetPageId: 4001, startTitle: "Old", targetTitle: "Boat" }].concat(
        Array.from({ length: count }, (_, i) => ({
          startPageId: 4100 + 2 * i,
          targetPageId: 4101 + 2 * i,
          startTitle: `S${i}`,
          targetTitle: `T${i}`,
        })),
      ),
    );
    const sea = await fleet(env, "b4", null, NOW, offers);
    expect(sea.boats.some((b) => b.from === 4000)).toBe(false);
    expect(sea.harbor).toEqual([]); // brought back, not docked
    expect(offers).toHaveBeenCalledWith("b4", FLEET_SIZE, expect.any(Set));
    expect((offers.mock.calls[0]![2] as Set<string>).has(raceKey(4000, 4001))).toBe(true);
  });

  it("marks your own voyages: arrived, or set out without arriving", async () => {
    const { launch } = launcherFrom(5000);
    await fleet(env, "b5", null, NOW, launch);
    await seedGame("ua", { lang: "b5", from: 5000, to: 5001, steps: 4, ms: 60_000, at: NOW - 2000 });
    await seedGame("ua", { lang: "b5", from: 5002, to: 5003, steps: 9, ms: null, at: NOW - 1000 });
    const sea = await fleet(env, "b5", "ua", NOW, launch);
    const you = Object.fromEntries(sea.boats.map((b) => [b.from, b.you]));
    expect(you[5000]).toBe("docked");
    expect(you[5002]).toBe("tried");
    expect(you[5004]).toBeNull();
    // Nobody is anyone without a session.
    expect((await fleet(env, "b5", null, NOW, launch)).boats.every((b) => b.you === null)).toBe(true);
  });

  it("serves the sea without user ids", async () => {
    // A full sea already: the request puts out nothing (no Wikipedia in tests).
    for (let i = 0; i < FLEET_SIZE; i += 1) {
      await env.DB.prepare(
        "INSERT INTO boats (id, wiki_language, start_page_id, target_page_id, start_title, target_title, launched_at) VALUES (?,?,?,?,?,?,?)",
      )
        .bind(crypto.randomUUID(), "vi", 6000 + 2 * i, 6001 + 2 * i, `S${i}`, `T${i}`, Date.now() - 1000)
        .run();
    }
    await seedGame("ua", { lang: "vi", from: 6000, to: 6001, steps: 4, ms: 60_000, at: Date.now() - 500 });
    const res = await SELF.fetch("https://wikirace.test/api/solo/boats?lang=vi");
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("ua");
    const body = JSON.parse(text) as { needed: number; boats: Array<{ from: number; docked: number }> };
    expect(body.needed).toBe(DOCK_CREW);
    expect(body.boats).toHaveLength(FLEET_SIZE);
    expect(body.boats[0]).toMatchObject({ from: 6000, docked: 1 });
  });
});
