import { SELF, env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { findGhost, recordGhost } from "../src/ghost";
import type { RoomDO } from "../src/room-do";

async function seedUser(id: string): Promise<void> {
  await env.DB.prepare("INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?,?,?)")
    .bind(id, id, 0)
    .run();
}
async function seedMatch(id: string): Promise<void> {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO matches (id, mode, wiki_language, start_page_id, target_page_id, ruleset_version, status) VALUES (?,?,?,?,?,?,?)",
  )
    .bind(id, "quick", "en", 1, 2, "v1", "finished")
    .run();
}

describe("ghost records", () => {
  it("records a ghost and finds it by start+target+language+ruleset", async () => {
    await seedMatch("gm1");
    const id = await recordGhost(env, {
      sourceMatchId: "gm1",
      wikiLanguage: "en",
      startPageId: 10,
      targetPageId: 20,
      rulesetVersion: "v1",
      path: [
        { toPageId: 15, relativeMs: 100 },
        { toPageId: 20, relativeMs: 300 },
      ],
    });
    expect(id).toBeTruthy();

    const ghost = await findGhost(env, {
      wikiLanguage: "en",
      startPageId: 10,
      targetPageId: 20,
      rulesetVersion: "v1",
    });
    expect(ghost?.path).toEqual([
      { toPageId: 15, relativeMs: 100 },
      { toPageId: 20, relativeMs: 300 },
    ]);
  });

  it("does not match a different start/target/language/ruleset", async () => {
    await seedMatch("gm2");
    await recordGhost(env, {
      sourceMatchId: "gm2",
      wikiLanguage: "en",
      startPageId: 30,
      targetPageId: 40,
      rulesetVersion: "v1",
      path: [{ toPageId: 40, relativeMs: 50 }],
    });
    expect(await findGhost(env, { wikiLanguage: "ja", startPageId: 30, targetPageId: 40, rulesetVersion: "v1" })).toBeNull();
    expect(await findGhost(env, { wikiLanguage: "en", startPageId: 30, targetPageId: 99, rulesetVersion: "v1" })).toBeNull();
    expect(await findGhost(env, { wikiLanguage: "en", startPageId: 30, targetPageId: 40, rulesetVersion: "v2" })).toBeNull();
  });

  it("supports official demo ghosts (not impersonating a real player)", async () => {
    await seedMatch("gm3");
    await recordGhost(env, {
      sourceMatchId: "gm3",
      wikiLanguage: "en",
      startPageId: 50,
      targetPageId: 60,
      rulesetVersion: "v1",
      path: [{ toPageId: 60, relativeMs: 10 }],
      visibility: "official",
    });
    const ghost = await findGhost(env, { wikiLanguage: "en", startPageId: 50, targetPageId: 60, rulesetVersion: "v1" });
    expect(ghost?.visibility).toBe("official");
  });

  it("auto-creates a ghost when a match finishes", async () => {
    await seedUser("ghost-u");
    const links = [
      { pageId: 1, linkedPageIds: [2] },
      { pageId: 2, linkedPageIds: [4] },
      { pageId: 4, linkedPageIds: [] },
    ];
    await runInDurableObject(env.ROOM.get(env.ROOM.idFromName("ghost-room")), async (instance) => {
      const room = instance as unknown as RoomDO;
      await room.ensurePlayer("ghost-u", "Ghost");
      const t0 = Date.now();
      await room.startMatch({
        startPageId: 1,
        targetPageId: 4,
        rulesetVersion: "v7", // unique ruleset to isolate this ghost
        wikiLanguage: "en",
        links,
        startedAt: t0,
      });
      await room.handleNavigate("ghost-u", { actionId: "g1", fromPageId: 1, toPageId: 2, serverTime: t0 + 100 });
      await room.handleNavigate("ghost-u", { actionId: "g2", fromPageId: 2, toPageId: 4, serverTime: t0 + 300 });
    });

    const ghost = await findGhost(env, {
      wikiLanguage: "en",
      startPageId: 1,
      targetPageId: 4,
      rulesetVersion: "v7",
    });
    expect(ghost?.path).toEqual([
      { toPageId: 2, relativeMs: 100 },
      { toPageId: 4, relativeMs: 300 },
    ]);
  });

  it("GET /api/ghost returns a matching ghost or 404 for Solo fallback", async () => {
    await seedMatch("gm-api");
    await recordGhost(env, {
      sourceMatchId: "gm-api",
      wikiLanguage: "en",
      startPageId: 70,
      targetPageId: 80,
      rulesetVersion: "v1",
      path: [{ toPageId: 80, relativeMs: 42 }],
    });

    const hit = await SELF.fetch("https://wikirace.test/api/ghost?lang=en&start=70&target=80&ruleset=v1");
    expect(hit.status).toBe(200);
    const body = (await hit.json()) as { available: boolean; ghost: { path: unknown[] } };
    expect(body.available).toBe(true);
    expect(body.ghost.path).toEqual([{ toPageId: 80, relativeMs: 42 }]);

    const miss = await SELF.fetch("https://wikirace.test/api/ghost?lang=en&start=70&target=81&ruleset=v1");
    expect(miss.status).toBe(404);
    expect((await miss.json()) as { available: boolean }).toEqual({ available: false });
  });

  it("skips a player ghost whose path has expired; official ghosts never expire", async () => {
    await seedMatch("gm-old");
    await seedMatch("gm-new");
    const day = 24 * 60 * 60 * 1000;
    const base = { wikiLanguage: "en", startPageId: 910, targetPageId: 920, rulesetVersion: "v1" };
    await recordGhost(env, { ...base, sourceMatchId: "gm-old", path: [{ toPageId: 920, relativeMs: 1 }] }, Date.now() - 40 * day);
    await recordGhost(env, { ...base, sourceMatchId: "gm-new", path: [{ toPageId: 920, relativeMs: 2 }] });
    expect((await findGhost(env, base))?.path).toEqual([{ toPageId: 920, relativeMs: 2 }]);

    const official = { wikiLanguage: "en", startPageId: 930, targetPageId: 940, rulesetVersion: "v1" };
    await recordGhost(
      env,
      { ...official, sourceMatchId: "gm-old", path: [{ toPageId: 940, relativeMs: 3 }], visibility: "official" },
      Date.now() - 400 * day,
    );
    expect((await findGhost(env, official))?.visibility).toBe("official");
  });
});
