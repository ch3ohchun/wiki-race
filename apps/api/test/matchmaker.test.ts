import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { MatchmakerDO } from "../src/matchmaker-do";

function mmStub(id: string) {
  return env.MATCHMAKER.get(env.MATCHMAKER.idFromName(id));
}

async function withMm<T>(id: string, fn: (mm: MatchmakerDO) => Promise<T>): Promise<T> {
  return runInDurableObject(mmStub(id), (instance) => fn(instance as unknown as MatchmakerDO));
}

describe("matchmaking queue", () => {
  it("pairs two players in the same language and gives both the same room", async () => {
    await withMm("mm-pair", async (mm) => {
      mm.setRoomFactory(async () => "room-xyz");
      const a = await mm.join("en", "user-a", "Alice", 1000);
      expect(a.status).toBe("waiting");
      const b = await mm.join("en", "user-b", "Bob", 1100);
      expect(b).toEqual({ status: "matched", ticket: expect.any(String), roomId: "room-xyz" });
      if (a.status !== "waiting") return;
      expect(await mm.poll(a.ticket, 1200)).toEqual({ status: "matched", roomId: "room-xyz" });
    });
  });

  it("does not pair across different languages", async () => {
    await withMm("mm-lang", async (mm) => {
      mm.setRoomFactory(async () => "room-x");
      const a = await mm.join("en", "user-a", "Alice", 1000);
      const b = await mm.join("ja", "user-b", "Bob", 1100);
      expect(a.status).toBe("waiting");
      expect(b.status).toBe("waiting"); // different language → no pairing
    });
  });

  it("cancel removes the player from the queue", async () => {
    await withMm("mm-cancel", async (mm) => {
      const a = await mm.join("en", "u", "U", 1000);
      if (a.status !== "waiting") throw new Error("expected waiting");
      await mm.cancel(a.ticket);
      expect(await mm.poll(a.ticket, 1100)).toEqual({ status: "expired" });
    });
  });

  it("offers a Ghost/Solo fallback after the timeout", async () => {
    await withMm("mm-timeout", async (mm) => {
      const a = await mm.join("en", "u", "U", 1000);
      if (a.status !== "waiting") throw new Error("expected waiting");
      expect(await mm.poll(a.ticket, 1000 + 31_000)).toEqual({
        status: "timeout",
        fallback: ["ghost", "solo"],
      });
    });
  });

  it("keeps only one queue entry per user on repeat join", async () => {
    await withMm("mm-dedup", async (mm) => {
      mm.setRoomFactory(async () => "room-dedup");
      const first = await mm.join("en", "u", "U", 1000);
      const second = await mm.join("en", "u", "U", 1100);
      expect(first.status).toBe("waiting");
      expect(second.status).toBe("waiting");
      if (first.status !== "waiting" || second.status !== "waiting") return;
      expect(second.ticket).toBe(first.ticket); // deduped to one entry

      const other = await mm.join("en", "v", "V", 1200);
      expect(other.status).toBe("matched"); // pairs with the single 'u' entry
      expect((await mm.poll(first.ticket, 1300)).status).toBe("matched");
    });
  });

  it("never pairs a player with someone who stopped polling (closed the tab)", async () => {
    await withMm("mm-stale", async (mm) => {
      mm.setRoomFactory(async () => "room-stale");
      const gone = await mm.join("en", "gone", "Gone", 1000); // never polls again
      // 10s later (> STALE_MS) a new player arrives: must NOT be matched to "gone".
      const fresh = await mm.join("en", "fresh", "Fresh", 11_000);
      expect(fresh.status).toBe("waiting");
      expect(gone.status).toBe("waiting");
    });
  });

  it("keeps pairing a player who is still polling", async () => {
    await withMm("mm-alive", async (mm) => {
      mm.setRoomFactory(async () => "room-alive");
      const a = await mm.join("en", "a", "A", 1000);
      if (a.status !== "waiting") throw new Error("expected waiting");
      // A keeps polling every ~1.5s, so is still present at t=11s.
      for (let t = 2500; t <= 10_000; t += 1500) {
        expect((await mm.poll(a.ticket, t)).status).toBe("waiting");
      }
      const b = await mm.join("en", "b", "B", 11_000);
      expect(b).toEqual({ status: "matched", ticket: expect.any(String), roomId: "room-alive" });
    });
  });
});
