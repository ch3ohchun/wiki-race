import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { RoomDO } from "../src/room-do";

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

interface MatchPlayerRow {
  user_id: string;
  steps: number;
  elapsed_ms: number | null;
  result: string;
}

async function matchPlayers(matchId: string): Promise<Record<string, MatchPlayerRow>> {
  const { results } = await env.DB.prepare(
    "SELECT user_id, steps, elapsed_ms, result FROM match_players WHERE match_id = ?",
  )
    .bind(matchId)
    .all<MatchPlayerRow>();
  return Object.fromEntries(results.map((r) => [r.user_id, r]));
}

describe("match settlement", () => {
  it("both finish: equal steps → faster wins; settlement is idempotent", async () => {
    await seedUser("user-a");
    await seedUser("user-b");
    const stub = stubFor("settle-time");

    const matchId = await runInDurableObject(stub, async (instance) => {
      const room = instance as unknown as RoomDO;
      await room.ensurePlayer("user-a", "Alice");
      await room.ensurePlayer("user-b", "Bob");
      const t0 = Date.now();
      await room.startMatch({
        startPageId: 1,
        targetPageId: 4,
        rulesetVersion: "v1",
        wikiLanguage: "en",
        links: LINKS,
        startedAt: t0,
      });
      // Alice: 2 steps, finishes at +200
      await room.handleNavigate("user-a", { actionId: "a1", fromPageId: 1, toPageId: 2, serverTime: t0 + 100 });
      await room.handleNavigate("user-a", { actionId: "a2", fromPageId: 2, toPageId: 4, serverTime: t0 + 200 });
      // Bob: 2 steps, finishes later at +300 → same steps, slower
      await room.handleNavigate("user-b", { actionId: "b1", fromPageId: 1, toPageId: 2, serverTime: t0 + 150 });
      await room.handleNavigate("user-b", { actionId: "b2", fromPageId: 2, toPageId: 4, serverTime: t0 + 300 });
      return room.getMatchId();
    });
    expect(matchId).not.toBeNull();

    const rows = await matchPlayers(matchId!);
    expect(Object.keys(rows).length).toBe(2);
    expect(rows["user-a"]?.result).toBe("win");
    expect(rows["user-b"]?.result).toBe("lose");
    expect(rows["user-a"]?.steps).toBe(2);

    // navigation_events aggregated (2 per player)
    const { results: navRows } = await env.DB.prepare(
      "SELECT user_id FROM navigation_events WHERE match_id = ?",
    )
      .bind(matchId!)
      .all();
    expect(navRows.length).toBe(4);

    // Idempotent: settling again does not duplicate rows.
    await runInDurableObject(stub, async (instance) => {
      await (instance as unknown as RoomDO).settle();
    });
    const again = await matchPlayers(matchId!);
    expect(Object.keys(again).length).toBe(2);
  });

  it("both finish identically → draw", async () => {
    await seedUser("user-c");
    await seedUser("user-d");
    const stub = stubFor("settle-draw");

    const matchId = await runInDurableObject(stub, async (instance) => {
      const room = instance as unknown as RoomDO;
      await room.ensurePlayer("user-c", "Carol");
      await room.ensurePlayer("user-d", "Dave");
      const t0 = Date.now();
      await room.startMatch({
        startPageId: 1,
        targetPageId: 4,
        rulesetVersion: "v1",
        wikiLanguage: "en",
        links: LINKS,
        startedAt: t0,
      });
      // Identical steps and finish times → draw.
      await room.handleNavigate("user-c", { actionId: "c1", fromPageId: 1, toPageId: 2, serverTime: t0 + 100 });
      await room.handleNavigate("user-d", { actionId: "d1", fromPageId: 1, toPageId: 2, serverTime: t0 + 100 });
      await room.handleNavigate("user-c", { actionId: "c2", fromPageId: 2, toPageId: 4, serverTime: t0 + 200 });
      await room.handleNavigate("user-d", { actionId: "d2", fromPageId: 2, toPageId: 4, serverTime: t0 + 200 });
      return room.getMatchId();
    });

    const rows = await matchPlayers(matchId!);
    expect(rows["user-c"]?.result).toBe("draw");
    expect(rows["user-d"]?.result).toBe("draw");
  });
});
