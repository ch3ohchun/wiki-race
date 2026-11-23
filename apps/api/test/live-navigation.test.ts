import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { RoomDO } from "../src/room-do";

async function seedUser(id: string): Promise<void> {
  await env.DB.prepare("INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?,?,?)")
    .bind(id, id, 0)
    .run();
}
function stubFor(roomId: string) {
  return env.ROOM.get(env.ROOM.idFromName(roomId));
}

describe("live match lazy link engine", () => {
  it("lazily loads each visited page's links and reaches the target", async () => {
    await seedUser("live-a");
    const graph: Record<number, number[]> = { 1: [2, 3], 2: [4], 3: [], 4: [] };
    const loaded: number[] = [];

    await runInDurableObject(stubFor("live-a-room"), async (instance) => {
      const room = instance as unknown as RoomDO;
      room.setLinkLoader(async (pageId) => {
        loaded.push(pageId);
        return graph[pageId] ?? [];
      });
      await room.ensurePlayer("live-a", "Alice");
      await room.startLiveMatch({
        startPageId: 1,
        targetPageId: 4,
        rulesetVersion: "v1",
        wikiLanguage: "en",
      });

      const a1 = await room.handleNavigate("live-a", { actionId: "a1", fromPageId: 1, toPageId: 2, serverTime: Date.now() });
      expect(a1.type).toBe("NAVIGATION_ACK");
      const a2 = await room.handleNavigate("live-a", { actionId: "a2", fromPageId: 2, toPageId: 4, serverTime: Date.now() });
      expect(a2.type).toBe("NAVIGATION_ACK");
      if (a2.type === "NAVIGATION_ACK") expect(a2.payload.steps).toBe(2);

      const progress = await room.getProgress("live-a");
      expect(progress?.currentPageId).toBe(4);
      expect(progress?.finishedAt).not.toBeNull();
    });

    expect(loaded).toEqual([1, 2]); // only the pages actually visited
  });

  it("rejects a jump not among the lazily-loaded links", async () => {
    await seedUser("live-b");
    const graph: Record<number, number[]> = { 1: [2, 3] };
    await runInDurableObject(stubFor("live-b-room"), async (instance) => {
      const room = instance as unknown as RoomDO;
      room.setLinkLoader(async (pageId) => graph[pageId] ?? []);
      await room.ensurePlayer("live-b", "Bob");
      await room.startLiveMatch({ startPageId: 1, targetPageId: 4, rulesetVersion: "v1", wikiLanguage: "en" });
      const res = await room.handleNavigate("live-b", { actionId: "x", fromPageId: 1, toPageId: 4, serverTime: Date.now() });
      expect(res.type).toBe("ERROR"); // 4 is not in page 1's links [2,3]
    });
  });

  it("does not re-load a page's links across revisits", async () => {
    await seedUser("live-c");
    const graph: Record<number, number[]> = { 1: [2], 2: [1, 4], 4: [] };
    const loaded: number[] = [];
    await runInDurableObject(stubFor("live-c-room"), async (instance) => {
      const room = instance as unknown as RoomDO;
      room.setLinkLoader(async (pageId) => {
        loaded.push(pageId);
        return graph[pageId] ?? [];
      });
      await room.ensurePlayer("live-c", "Carol");
      await room.startLiveMatch({ startPageId: 1, targetPageId: 4, rulesetVersion: "v1", wikiLanguage: "en" });
      await room.handleNavigate("live-c", { actionId: "c1", fromPageId: 1, toPageId: 2, serverTime: Date.now() });
      await room.handleNavigate("live-c", { actionId: "c2", fromPageId: 2, toPageId: 1, serverTime: Date.now() });
      await room.handleNavigate("live-c", { actionId: "c3", fromPageId: 1, toPageId: 2, serverTime: Date.now() });
      await room.handleNavigate("live-c", { actionId: "c4", fromPageId: 2, toPageId: 4, serverTime: Date.now() });
    });
    expect(loaded).toEqual([1, 2]); // each page loaded exactly once despite revisits
  });

  it("submits a ranked daily result when a live daily match finishes", async () => {
    await seedUser("live-d");
    const challengeId = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO challenges (id, challenge_date, start_concept_id, target_concept_id, status, published_at) VALUES (?,?,?,?,?,?)",
    )
      .bind(challengeId, "2027-03-01", "s", "t", "published", 0)
      .run();

    const graph: Record<number, number[]> = { 1: [2], 2: [4], 4: [] };
    await runInDurableObject(stubFor("live-d-room"), async (instance) => {
      const room = instance as unknown as RoomDO;
      room.setLinkLoader(async (pageId) => graph[pageId] ?? []);
      await room.ensurePlayer("live-d", "Dana");
      await room.startLiveMatch({
        startPageId: 1,
        targetPageId: 4,
        rulesetVersion: "v1",
        wikiLanguage: "en",
        challengeId,
      });
      await room.handleNavigate("live-d", { actionId: "d1", fromPageId: 1, toPageId: 2, serverTime: Date.now() });
      await room.handleNavigate("live-d", { actionId: "d2", fromPageId: 2, toPageId: 4, serverTime: Date.now() });
    });

    const row = await env.DB.prepare(
      "SELECT steps FROM daily_results WHERE challenge_id = ? AND user_id = 'live-d'",
    )
      .bind(challengeId)
      .first<{ steps: number }>();
    expect(row?.steps).toBe(2);
  });

  it("resolves a NAVIGATE sent by link title over the WebSocket (quick-match path)", async () => {
    await seedUser("wst-u");
    const pageTitles: Record<number, string[]> = { 1: ["Node Two"], 2: [] };
    const titles: Record<string, number> = { "Node Two": 2 };

    await runInDurableObject(stubFor("wst-room"), async (instance, state) => {
      const room = instance as unknown as RoomDO;
      // Fast path validates the clicked title against the page's link TITLES.
      room.setTitlesLoader(async (pageId) => pageTitles[pageId] ?? []);
      room.setTitleResolver(async (t) => titles[t] ?? null);
      await room.ensurePlayer("wst-u", "U");
      await room.startLiveMatch({
        startPageId: 1,
        targetPageId: 2,
        rulesetVersion: "v1",
        wikiLanguage: "en",
      });

      const pair = new WebSocketPair();
      const server = pair[1];
      state.acceptWebSocket(server);
      const frame = (type: string, payload: unknown) =>
        JSON.stringify({
          type,
          protocolVersion: 1,
          matchId: crypto.randomUUID(),
          playerSession: "wst-u",
          actionId: crypto.randomUUID(),
          expectedStateVersion: 0,
          payload,
        });
      await room.webSocketMessage(server, frame("JOIN_ROOM", { inviteCode: "", displayName: "U" }));
      await room.webSocketMessage(server, frame("NAVIGATE", { fromPageId: 1, toTitle: "Node Two" }));

      const progress = await room.getProgress("wst-u");
      expect(progress?.currentPageId).toBe(2); // title resolved → moved to page 2
      expect(progress?.steps).toBe(1);
    });
  });

  it("navigate-by-title validates via page titles, not mass link-id resolution", async () => {
    await seedUser("fast-u");
    await runInDurableObject(stubFor("fast-room"), async (instance) => {
      const room = instance as unknown as RoomDO;
      room.setTitlesLoader(async (pageId) => (pageId === 1 ? ["Target Page"] : []));
      room.setTitleResolver(async (t) => (t === "Target Page" ? 9 : null));
      // The old slow path resolved every link id; it must NOT be used now.
      room.setLinkLoader(async () => {
        throw new Error("mass link-id resolution should not run on the title path");
      });
      await room.ensurePlayer("fast-u", "F");
      await room.startLiveMatch({
        startPageId: 1,
        targetPageId: 9,
        rulesetVersion: "v1",
        wikiLanguage: "en",
      });
      const ack = await room.handleNavigate("fast-u", {
        actionId: "f1",
        fromPageId: 1,
        toTitle: "Target Page",
        serverTime: Date.now(),
      });
      expect(ack.type).toBe("NAVIGATION_ACK");
      if (ack.type === "NAVIGATION_ACK") {
        expect(ack.payload.currentPageId).toBe(9);
        expect(ack.payload.steps).toBe(1);
      }
    });
  });

  it("never loses an opponent's move made while this move awaited the network", async () => {
    await seedUser("race-a");
    await seedUser("race-b");
    await runInDurableObject(stubFor("race-room"), async (instance) => {
      const room = instance as unknown as RoomDO;
      room.setTitlesLoader(async () => ["Slow", "Fast"]);
      let release!: () => void;
      const gate = new Promise<void>((r) => {
        release = r;
      });
      // A's destination resolves slowly (as a live Wikipedia lookup would).
      room.setTitleResolver(async (title) => {
        if (title === "Slow") await gate;
        return title === "Slow" ? 2 : 3;
      });
      await room.ensurePlayer("race-a", "A");
      await room.ensurePlayer("race-b", "B");
      await room.startLiveMatch({ startPageId: 1, targetPageId: 9, rulesetVersion: "v1", wikiLanguage: "en" });

      const aPending = room.handleNavigate("race-a", { actionId: "a1", fromPageId: 1, toTitle: "Slow", serverTime: Date.now() });
      await new Promise((r) => setTimeout(r, 20)); // A is now waiting on the resolver
      const b = await room.handleNavigate("race-b", { actionId: "b1", fromPageId: 1, toTitle: "Fast", serverTime: Date.now() });
      expect(b.type).toBe("NAVIGATION_ACK");
      release();
      const a = await aPending;
      expect(a.type).toBe("NAVIGATION_ACK");

      // Both moves survive: A's late write must not restore B's pre-move state.
      expect((await room.getProgress("race-a"))?.currentPageId).toBe(2);
      expect((await room.getProgress("race-b"))?.currentPageId).toBe(3);
      expect((await room.getProgress("race-b"))?.steps).toBe(1);
    });
  });

  it("answers a retried action with the current state instead of a second step", async () => {
    await seedUser("retry-a");
    await runInDurableObject(stubFor("retry-room"), async (instance) => {
      const room = instance as unknown as RoomDO;
      room.setTitlesLoader(async () => ["Next"]);
      room.setTitleResolver(async () => 2);
      await room.ensurePlayer("retry-a", "A");
      await room.startLiveMatch({ startPageId: 1, targetPageId: 9, rulesetVersion: "v1", wikiLanguage: "en" });
      const first = await room.handleNavigate("retry-a", { actionId: "same", fromPageId: 1, toTitle: "Next", serverTime: Date.now() });
      // The response was "lost"; the client retries the same action from the same page.
      const again = await room.handleNavigate("retry-a", { actionId: "same", fromPageId: 1, toTitle: "Next", serverTime: Date.now() });
      expect(first.type).toBe("NAVIGATION_ACK");
      expect(again.type).toBe("NAVIGATION_ACK");
      if (again.type === "NAVIGATION_ACK") {
        expect(again.payload.currentPageId).toBe(2);
        expect(again.payload.steps).toBe(1);
      }
    });
  });

  it("validates with the Worker's hints and never calls the loaders", async () => {
    await seedUser("hint-a");
    await runInDurableObject(stubFor("hint-room"), async (instance) => {
      const room = instance as unknown as RoomDO;
      const used: string[] = [];
      room.setTitlesLoader(async () => {
        used.push("titles");
        return [];
      });
      room.setTitleResolver(async () => {
        used.push("resolve");
        return null;
      });
      await room.ensurePlayer("hint-a", "A");
      await room.startLiveMatch({ startPageId: 1, targetPageId: 9, rulesetVersion: "v1", wikiLanguage: "en" });
      const ack = await room.handleNavigate("hint-a", {
        actionId: "h1",
        fromPageId: 1,
        toTitle: "Next",
        serverTime: Date.now(),
        hints: { language: "en", fromLinks: ["Next"], toPageId: 5 },
      });
      expect(ack.type).toBe("NAVIGATION_ACK");
      if (ack.type === "NAVIGATION_ACK") expect(ack.payload.currentPageId).toBe(5);
      // Hints cover it all: no lookups, and no background warm (the Worker will
      // bring the next page's links too).
      expect(used).toEqual([]);
    });
  });

  it("ignores hints for another language (they describe a different article)", async () => {
    await seedUser("hint-b");
    await runInDurableObject(stubFor("hint-room-b"), async (instance) => {
      const room = instance as unknown as RoomDO;
      room.setTitlesLoader(async () => ["Real"]);
      room.setTitleResolver(async () => 7);
      await room.ensurePlayer("hint-b", "B");
      await room.startLiveMatch({ startPageId: 1, targetPageId: 9, rulesetVersion: "v1", wikiLanguage: "ja" });
      const res = await room.handleNavigate("hint-b", {
        actionId: "h2",
        fromPageId: 1,
        toTitle: "Fake",
        serverTime: Date.now(),
        hints: { language: "en", fromLinks: ["Fake"], toPageId: 9 },
      });
      expect(res.type).toBe("ERROR"); // "Fake" isn't on the real ja page
    });
  });

  it("tells a client that fell behind where the server has it", async () => {
    await seedUser("sync-a");
    await runInDurableObject(stubFor("sync-room"), async (instance) => {
      const room = instance as unknown as RoomDO;
      room.setTitlesLoader(async () => ["Next", "Other"]);
      room.setTitleResolver(async (t) => (t === "Next" ? 2 : 3));
      await room.ensurePlayer("sync-a", "A");
      await room.startLiveMatch({ startPageId: 1, targetPageId: 9, rulesetVersion: "v1", wikiLanguage: "en" });
      await room.handleNavigate("sync-a", { actionId: "s1", fromPageId: 1, toTitle: "Next", serverTime: Date.now() });
      // The client never saw that ACK and clicks again from page 1.
      const res = await room.handleNavigate("sync-a", { actionId: "s2", fromPageId: 1, toTitle: "Other", serverTime: Date.now() });
      expect(res.type).toBe("ERROR");
      if (res.type === "ERROR") {
        expect(res.payload.code).toBe("NAV_OUT_OF_SYNC");
        expect(res.payload.currentPageId).toBe(2);
        expect(res.payload.steps).toBe(1);
      }
    });
  });

  it("gets the next page's links ready after a WebSocket-path move", async () => {
    await seedUser("warm-a");
    await runInDurableObject(stubFor("warm-room"), async (instance) => {
      const room = instance as unknown as RoomDO;
      const loads: number[] = [];
      room.setTitlesLoader(async (pageId) => {
        loads.push(pageId);
        return pageId === 1 ? ["Two"] : ["Three"];
      });
      room.setTitleResolver(async (t) => (t === "Two" ? 2 : 3));
      await room.ensurePlayer("warm-a", "A");
      await room.startLiveMatch({ startPageId: 1, targetPageId: 9, rulesetVersion: "v1", wikiLanguage: "en" });
      await room.handleNavigate("warm-a", { actionId: "w1", fromPageId: 1, toTitle: "Two", serverTime: Date.now() });
      expect(loads).toEqual([1, 2]); // page 2 warmed right after the move
      // The next click uses the warmed list instead of loading page 2 again.
      const ack = await room.handleNavigate("warm-a", { actionId: "w2", fromPageId: 2, toTitle: "Three", serverTime: Date.now() });
      expect(ack.type).toBe("NAVIGATION_ACK");
      expect(loads).toEqual([1, 2, 3]);
    });
  });

  it("gives single-player games a 30-minute cap and reports it", async () => {
    await seedUser("cap-a");
    await runInDurableObject(stubFor("cap-room"), async (instance, state) => {
      const room = instance as unknown as RoomDO;
      room.setTitlesLoader(async () => []); // the start-page warm must stay offline
      const before = Date.now();
      const res = await room.fetch(
        new Request("https://room/cap-room/live/start", {
          method: "POST",
          body: JSON.stringify({
            userId: "cap-a",
            displayName: "C",
            challenge: { startPageId: 1, targetPageId: 9, wikiLanguage: "en", rulesetVersion: "v1", mode: "solo" },
          }),
        }),
      );
      const data = (await res.json()) as { limitMs?: number };
      expect(data.limitMs).toBe(30 * 60_000);
      const alarm = await state.storage.getAlarm();
      expect(alarm).not.toBeNull();
      expect(alarm! - before).toBeGreaterThanOrEqual(30 * 60_000 - 1000);
    });
  });

  it("answers a retry of the winning move after the game ended, instead of NO_MATCH", async () => {
    await seedUser("win-a");
    await runInDurableObject(stubFor("win-room"), async (instance) => {
      const room = instance as unknown as RoomDO;
      room.setTitlesLoader(async () => ["Goal"]);
      room.setTitleResolver(async () => 9);
      await room.ensurePlayer("win-a", "A");
      await room.startLiveMatch({ startPageId: 1, targetPageId: 9, rulesetVersion: "v1", wikiLanguage: "en" });
      const move = { actionId: "win", fromPageId: 1, toTitle: "Goal", serverTime: Date.now() };
      expect((await room.handleNavigate("win-a", move)).type).toBe("NAVIGATION_ACK");
      const again = await room.handleNavigate("win-a", move); // response was lost; client retries
      expect(again.type).toBe("NAVIGATION_ACK");
      if (again.type === "NAVIGATION_ACK") expect(again.payload.currentPageId).toBe(9);
      const other = await room.handleNavigate("win-a", { ...move, actionId: "other" });
      expect(other.type).toBe("ERROR");
    });
  });
});

describe("a link that leads back to the same page", () => {
  it("is turned away without a step (e.g. 鋼印 redirects to 印章, the page it's on)", async () => {
    await seedUser("loop-u");
    await runInDurableObject(stubFor("loop-room"), async (instance) => {
      const room = instance as unknown as RoomDO;
      room.setTitlesLoader(async (pageId) => (pageId === 1 ? ["鋼印", "Next"] : []));
      // "鋼印" is a redirect to this very article; "Next" is a real move.
      room.setTitleResolver(async (t) => (t === "鋼印" ? 1 : t === "Next" ? 2 : null));
      await room.ensurePlayer("loop-u", "L");
      await room.startLiveMatch({ startPageId: 1, targetPageId: 9, rulesetVersion: "v1", wikiLanguage: "zh-tw" });

      const loop = await room.handleNavigate("loop-u", { actionId: "l1", fromPageId: 1, toTitle: "鋼印", serverTime: Date.now() });
      expect(loop.type).toBe("ERROR");
      if (loop.type === "ERROR") {
        expect(loop.payload.code).toBe("NAV_SAME_PAGE");
        expect(loop.payload).toMatchObject({ currentPageId: 1, steps: 0 });
      }
      // Clicking it again changes nothing either; a real link still counts as the first step.
      await room.handleNavigate("loop-u", { actionId: "l2", fromPageId: 1, toTitle: "鋼印", serverTime: Date.now() });
      const next = await room.handleNavigate("loop-u", { actionId: "n1", fromPageId: 1, toTitle: "Next", serverTime: Date.now() });
      expect(next.type).toBe("NAVIGATION_ACK");
      if (next.type === "NAVIGATION_ACK") expect(next.payload).toMatchObject({ steps: 1, currentPageId: 2 });
    });
  });
});

describe("the official time of a finished run", () => {
  it("comes back on the move that reached the target, and on a retry of it", async () => {
    await seedUser("time-u");
    await runInDurableObject(stubFor("time-room"), async (instance, state) => {
      const room = instance as unknown as RoomDO;
      room.setTitlesLoader(async (pageId) => (pageId === 1 ? ["Mid"] : pageId === 2 ? ["Goal"] : []));
      room.setTitleResolver(async (t) => (t === "Mid" ? 2 : t === "Goal" ? 9 : null));
      await room.ensurePlayer("time-u", "T");
      await room.startLiveMatch({ startPageId: 1, targetPageId: 9, rulesetVersion: "v1", wikiLanguage: "en" });
      // Pretend the race began 70 seconds ago.
      const match = (await state.storage.get<{ startedAt: number }>("match"))!;
      await state.storage.put("match", { ...match, startedAt: Date.now() - 70_000 });

      const mid = await room.handleNavigate("time-u", { actionId: "t1", fromPageId: 1, toTitle: "Mid", serverTime: Date.now() });
      expect(mid.type === "NAVIGATION_ACK" && mid.payload.elapsedMs).toBeUndefined(); // not finished yet

      const move = { actionId: "t2", fromPageId: 2, toTitle: "Goal" };
      const goal = await room.handleNavigate("time-u", { ...move, serverTime: Date.now() });
      expect(goal.type).toBe("NAVIGATION_ACK");
      const official = goal.type === "NAVIGATION_ACK" ? goal.payload.elapsedMs : undefined;
      expect(official).toBeGreaterThanOrEqual(70_000);
      expect(official).toBeLessThan(75_000);

      // The same move again (its response was lost): the same official time.
      const retry = await room.handleNavigate("time-u", { ...move, serverTime: Date.now() + 5_000 });
      expect(retry.type === "NAVIGATION_ACK" && retry.payload.elapsedMs).toBe(official);
    });
  });
});
