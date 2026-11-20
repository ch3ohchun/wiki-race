import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { RoomDO } from "../src/room-do";

// Invariants under PRD §10.3 fault injection: zero lost events, zero double
// scoring, zero double settlement. (Latency / packet-loss recovery is covered by
// RESUME in resume.test.ts; upstream 429/5xx retry by article.test.ts.)

const LINKS = [
  { pageId: 1, linkedPageIds: [2, 3] },
  { pageId: 2, linkedPageIds: [1, 4] },
  { pageId: 3, linkedPageIds: [4] },
  { pageId: 4, linkedPageIds: [] },
];

function stubFor(roomId: string) {
  return env.ROOM.get(env.ROOM.idFromName(roomId));
}
async function seedUser(id: string): Promise<void> {
  await env.DB.prepare("INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?,?,?)")
    .bind(id, id, 0)
    .run();
}

describe("fault injection — invariants hold", () => {
  it("no double scoring under duplicate delivery (multi-tab / retransmit / duplicate queue)", async () => {
    await seedUser("fi-a");
    await runInDurableObject(stubFor("fi-dup"), async (instance) => {
      const room = instance as unknown as RoomDO;
      await room.ensurePlayer("fi-a", "A");
      await room.startMatch({
        startPageId: 1,
        targetPageId: 4,
        rulesetVersion: "v1",
        wikiLanguage: "en",
        links: LINKS,
        startedAt: 1000,
      });
      const cmd = { actionId: "dup-1", fromPageId: 1, toPageId: 2, serverTime: 1100 };
      await room.handleNavigate("fi-a", cmd);
      await room.handleNavigate("fi-a", cmd);
      await room.handleNavigate("fi-a", cmd);
      expect((await room.getProgress("fi-a"))?.steps).toBe(1);
    });
  });

  it("no double settlement when settle runs again (retry after transient D1 failure / duplicate alarm)", async () => {
    await seedUser("fi-b");
    const matchId = await runInDurableObject(stubFor("fi-settle"), async (instance) => {
      const room = instance as unknown as RoomDO;
      await room.ensurePlayer("fi-b", "B");
      const t0 = Date.now();
      await room.startMatch({
        startPageId: 1,
        targetPageId: 4,
        rulesetVersion: "v1",
        wikiLanguage: "en",
        links: LINKS,
        startedAt: t0,
      });
      await room.handleNavigate("fi-b", { actionId: "m1", fromPageId: 1, toPageId: 2, serverTime: t0 + 1000 });
      await room.handleNavigate("fi-b", { actionId: "m2", fromPageId: 2, toPageId: 4, serverTime: t0 + 2000 });
      await room.settle(); // explicit retries
      await room.settle();
      return room.getMatchId();
    });

    const players = await env.DB.prepare(
      "SELECT COUNT(*) AS c FROM match_players WHERE match_id = ?",
    )
      .bind(matchId)
      .first<{ c: number }>();
    expect(players?.c).toBe(1);
    const navEvents = await env.DB.prepare(
      "SELECT COUNT(*) AS c FROM navigation_events WHERE match_id = ?",
    )
      .bind(matchId)
      .first<{ c: number }>();
    expect(navEvents?.c).toBe(2); // two moves, not duplicated
  });

  it("an upstream link-load failure returns ERROR and never counts a move", async () => {
    await seedUser("fi-c");
    await runInDurableObject(stubFor("fi-upstream"), async (instance) => {
      const room = instance as unknown as RoomDO;
      let attempts = 0;
      room.setLinkLoader(async (pageId) => {
        if (pageId === 1 && attempts++ === 0) throw new Error("simulated upstream 5xx");
        return ({ 1: [2], 2: [4] } as Record<number, number[]>)[pageId] ?? [];
      });
      await room.ensurePlayer("fi-c", "C");
      await room.startLiveMatch({ startPageId: 1, targetPageId: 4, rulesetVersion: "v1", wikiLanguage: "en" });

      const failed = await room.handleNavigate("fi-c", { actionId: "u1", fromPageId: 1, toPageId: 2, serverTime: Date.now() });
      expect(failed.type).toBe("ERROR");
      expect((await room.getProgress("fi-c"))?.steps).toBe(0); // nothing lost, nothing counted

      const ok = await room.handleNavigate("fi-c", { actionId: "u2", fromPageId: 1, toPageId: 2, serverTime: Date.now() });
      expect(ok.type).toBe("NAVIGATION_ACK");
      expect((await room.getProgress("fi-c"))?.steps).toBe(1);
    });
  });

  it("scoring is unaffected by client clock skew (server-authoritative time)", async () => {
    await seedUser("fi-d");
    await runInDurableObject(stubFor("fi-clock"), async (instance) => {
      const room = instance as unknown as RoomDO;
      await room.ensurePlayer("fi-d", "D");
      await room.startMatch({
        startPageId: 1,
        targetPageId: 4,
        rulesetVersion: "v1",
        wikiLanguage: "en",
        links: LINKS,
        startedAt: 1000,
      });
      // The NAVIGATE wire frame carries no client timestamp; the DO assigns serverTime.
      // Even a wildly skewed value cannot change steps/current page.
      const ack = await room.handleNavigate("fi-d", {
        actionId: "c1",
        fromPageId: 1,
        toPageId: 2,
        serverTime: 9_999_999_999_999,
      });
      expect(ack.type).toBe("NAVIGATION_ACK");
      const progress = await room.getProgress("fi-d");
      expect(progress?.steps).toBe(1);
      expect(progress?.currentPageId).toBe(2);
    });
  });
});
