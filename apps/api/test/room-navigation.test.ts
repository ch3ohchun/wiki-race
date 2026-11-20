import { env, evictDurableObject, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { RoomDO } from "../src/room-do";

async function seedUser(id: string): Promise<void> {
  await env.DB.prepare("INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?,?,?)")
    .bind(id, id, 0)
    .run();
}

const LINKS = [
  { pageId: 1, linkedPageIds: [2, 3] },
  { pageId: 2, linkedPageIds: [1, 4] },
  { pageId: 3, linkedPageIds: [4] },
  { pageId: 4, linkedPageIds: [] },
];

function stubFor(roomId: string) {
  return env.ROOM.get(env.ROOM.idFromName(roomId));
}

async function withRoom<T>(roomId: string, fn: (room: RoomDO) => Promise<T>): Promise<T> {
  return runInDurableObject(stubFor(roomId), (instance) => fn(instance as unknown as RoomDO));
}

async function seed(room: RoomDO): Promise<void> {
  await seedUser("sess-a");
  await room.ensurePlayer("sess-a", "Alice");
  await room.startMatch({
    startPageId: 1,
    targetPageId: 4,
    rulesetVersion: "v1",
    wikiLanguage: "en",
    links: LINKS,
    startedAt: 1000,
  });
}

describe("RoomDO navigation validation", () => {
  it("accepts a legal move and increments steps by 1", async () => {
    await withRoom("room-legal", async (room) => {
      await seed(room);
      const ack = await room.handleNavigate("sess-a", {
        actionId: "a1",
        fromPageId: 1,
        toPageId: 2,
        serverTime: 1001,
      });
      expect(ack.type).toBe("NAVIGATION_ACK");
      if (ack.type !== "NAVIGATION_ACK") return;
      expect(ack.payload.accepted).toBe(true);
      expect(ack.payload.steps).toBe(1);
      expect(ack.payload.currentPageId).toBe(2);
    });
  });

  it("rejects an illegal (non-linked) move with ERROR", async () => {
    await withRoom("room-illegal", async (room) => {
      await seed(room);
      const res = await room.handleNavigate("sess-a", {
        actionId: "x",
        fromPageId: 1,
        toPageId: 4, // not linked from 1
        serverTime: 1001,
      });
      expect(res.type).toBe("ERROR");
    });
  });

  it("counts a repeated actionId only once (idempotent)", async () => {
    await withRoom("room-dup", async (room) => {
      await seed(room);
      const cmd = { actionId: "dup", fromPageId: 1, toPageId: 2, serverTime: 1001 };
      const first = await room.handleNavigate("sess-a", cmd);
      const second = await room.handleNavigate("sess-a", cmd);
      expect(first.type).toBe("NAVIGATION_ACK");
      expect(second.type).toBe("NAVIGATION_ACK");
      if (first.type === "NAVIGATION_ACK") expect(first.payload.steps).toBe(1);
      if (second.type === "NAVIGATION_ACK") expect(second.payload.steps).toBe(1);
      const progress = await room.getProgress("sess-a");
      expect(progress?.steps).toBe(1);
    });
  });

  it("marks finished when the target is reached", async () => {
    await withRoom("room-finish", async (room) => {
      await seed(room);
      await room.handleNavigate("sess-a", { actionId: "a1", fromPageId: 1, toPageId: 2, serverTime: 1001 });
      const ack = await room.handleNavigate("sess-a", { actionId: "a2", fromPageId: 2, toPageId: 4, serverTime: 1002 });
      expect(ack.type).toBe("NAVIGATION_ACK");
      if (ack.type === "NAVIGATION_ACK") expect(ack.payload.steps).toBe(2);
      const progress = await room.getProgress("sess-a");
      expect(progress?.currentPageId).toBe(4);
      expect(progress?.finishedAt).toBe(1002);
    });
  });

  it("restores state after a DO restart (eviction)", async () => {
    const roomId = "room-restart";
    await withRoom(roomId, async (room) => {
      await seed(room);
      await room.handleNavigate("sess-a", { actionId: "a1", fromPageId: 1, toPageId: 2, serverTime: 1001 });
    });

    await evictDurableObject(stubFor(roomId)); // simulate a restart

    await withRoom(roomId, async (room) => {
      const progress = await room.getProgress("sess-a");
      expect(progress?.currentPageId).toBe(2);
      expect(progress?.steps).toBe(1);
    });
  });
});
