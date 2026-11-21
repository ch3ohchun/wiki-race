import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { getPoliticsTarget } from "../src/politics";
import type { RoomDO } from "../src/room-do";

const POLITICS = 900; // fixture "Politics" page id

async function seedUser(id: string): Promise<void> {
  await env.DB.prepare("INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?,?,?)")
    .bind(id, id, 0)
    .run();
}

describe("politics mode", () => {
  it("maps supported languages to their Politics article title", () => {
    expect(getPoliticsTarget("en")).toBe("Politics");
    expect(getPoliticsTarget("zh")).toBe("政治");
    expect(getPoliticsTarget("zh-tw")).toBe("政治");
    expect(getPoliticsTarget("ja")).toBe("政治");
    expect(getPoliticsTarget("ko")).toBe("정치");
    expect(getPoliticsTarget("fr")).toBe("Politique");
    expect(getPoliticsTarget("de")).toBe("Politik");
    expect(getPoliticsTarget("xx")).toBeNull(); // unsupported → mode disabled
  });

  it("creates a fixed politics-target match and records a solo walk to it", async () => {
    await seedUser("pol-u");
    const graph: Record<number, number[]> = { 1: [2], 2: [POLITICS], [POLITICS]: [] };

    await runInDurableObject(env.ROOM.get(env.ROOM.idFromName("pol-room")), async (instance) => {
      const room = instance as unknown as RoomDO;
      room.setLinkLoader(async (pageId) => graph[pageId] ?? []);
      await room.ensurePlayer("pol-u", "Pol");
      // free start (1), fixed target = Politics
      await room.startLiveMatch({
        startPageId: 1,
        targetPageId: POLITICS,
        rulesetVersion: "v1",
        wikiLanguage: "en",
      });
      expect(await room.getMatchId()).toBeTruthy();

      await room.handleNavigate("pol-u", { actionId: "p1", fromPageId: 1, toPageId: 2, serverTime: Date.now() });
      const ack = await room.handleNavigate("pol-u", {
        actionId: "p2",
        fromPageId: 2,
        toPageId: POLITICS,
        serverTime: Date.now(),
      });
      expect(ack.type).toBe("NAVIGATION_ACK");
      if (ack.type === "NAVIGATION_ACK") {
        expect(ack.payload.currentPageId).toBe(POLITICS);
        expect(ack.payload.steps).toBe(2);
      }
    });

    const row = await env.DB.prepare(
      "SELECT mp.steps, mp.result, m.target_page_id FROM match_players mp JOIN matches m ON m.id = mp.match_id WHERE mp.user_id = 'pol-u'",
    ).first<{ steps: number; result: string; target_page_id: number }>();
    expect(row?.target_page_id).toBe(POLITICS);
    expect(row?.steps).toBe(2);
    expect(row?.result).toBe("win");
  });
});
