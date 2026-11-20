import { SELF, env, evictDurableObject, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { RoomDO } from "../src/room-do";

interface Msg {
  type: string;
  payload: Record<string, unknown>;
}

const LINKS = [
  { pageId: 1, linkedPageIds: [2, 3] },
  { pageId: 2, linkedPageIds: [1, 4] },
  { pageId: 3, linkedPageIds: [4] },
  { pageId: 4, linkedPageIds: [] },
];

async function connect(roomId: string): Promise<WebSocket> {
  const res = await SELF.fetch(`https://wikirace.test/rooms/${roomId}/connect`, {
    headers: { Upgrade: "websocket" },
  });
  const ws = res.webSocket;
  if (!ws) throw new Error(`no webSocket (status ${res.status})`);
  ws.accept();
  return ws;
}

function waitForType(ws: WebSocket, type: string, timeoutMs = 3000): Promise<Msg> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${type}`)), timeoutMs);
    ws.addEventListener("message", (event: MessageEvent) => {
      const msg = JSON.parse(event.data as string) as Msg;
      if (msg.type === type) {
        clearTimeout(timer);
        resolve(msg);
      }
    });
  });
}

function frame(type: string, roomId: string, session: string, payload: unknown): string {
  return JSON.stringify({
    type,
    protocolVersion: 1,
    matchId: roomId,
    playerSession: session,
    actionId: crypto.randomUUID(),
    expectedStateVersion: 0,
    payload,
  });
}

async function createRoom(): Promise<{ roomId: string; inviteCode: string }> {
  const sessionRes = await SELF.fetch("https://wikirace.test/api/session");
  const cookie = (sessionRes.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
  const res = await SELF.fetch("https://wikirace.test/api/rooms", {
    method: "POST",
    headers: { Cookie: cookie, "content-type": "application/json" },
    body: JSON.stringify({ puzzleId: "demo-en" }),
  });
  return (await res.json()) as { roomId: string; inviteCode: string };
}

function playerSteps(snapshot: Msg, displayName: string): number | undefined {
  const players = snapshot.payload.players as Array<{ displayName: string; steps: number }>;
  return players.find((p) => p.displayName === displayName)?.steps;
}

describe("disconnect / reconnect", () => {
  it("reconnect via RESUME preserves steps; opponent sees DISCONNECTED then RECONNECTED", async () => {
    const { roomId, inviteCode } = await createRoom();
    const alice = await connect(roomId);
    const bob = await connect(roomId);
    const started = Promise.all([
      waitForType(alice, "MATCH_STARTED"),
      waitForType(bob, "MATCH_STARTED"),
    ]);
    alice.send(frame("JOIN_ROOM", roomId, "sess-a", { inviteCode, displayName: "Alice" }));
    bob.send(frame("JOIN_ROOM", roomId, "sess-b", { inviteCode, displayName: "Bob" }));
    alice.send(frame("READY", roomId, "sess-a", { ready: true }));
    bob.send(frame("READY", roomId, "sess-b", { ready: true }));
    await started;

    // Alice takes one legal step.
    const ack = waitForType(alice, "NAVIGATION_ACK");
    alice.send(frame("NAVIGATE", roomId, "sess-a", { fromPageId: 1, toPageId: 2 }));
    await ack;

    // Alice drops; Bob is told.
    const bobDisconnect = waitForType(bob, "PLAYER_DISCONNECTED");
    alice.close();
    await bobDisconnect;

    // Alice reconnects on a fresh socket and resumes.
    const alice2 = await connect(roomId);
    const bobReconnect = waitForType(bob, "PLAYER_RECONNECTED");
    const resumeSnapshot = waitForType(alice2, "ROOM_SNAPSHOT");
    alice2.send(frame("RESUME", roomId, "sess-a", { lastSequenceNumber: 0 }));

    const snapshot = await resumeSnapshot;
    expect(playerSteps(snapshot, "Alice")).toBe(1); // steps preserved, not reset or incremented
    await bobReconnect;
  });

  it("recovers state across a DO restart and resumes", async () => {
    const roomId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    const stub = env.ROOM.get(env.ROOM.idFromName(roomId));

    await runInDurableObject(stub, async (instance) => {
      const room = instance as unknown as RoomDO;
      await room.ensurePlayer("sess-a", "Alice");
      const t0 = Date.now();
      await room.startMatch({
        startPageId: 1,
        targetPageId: 4,
        rulesetVersion: "v1",
        wikiLanguage: "en",
        links: LINKS,
        startedAt: t0,
      });
      await room.handleNavigate("sess-a", { actionId: "a1", fromPageId: 1, toPageId: 2, serverTime: t0 + 100 });
    });

    await evictDurableObject(stub); // simulate deploy / restart

    const ws = await connect(roomId);
    const snapshotPromise = waitForType(ws, "ROOM_SNAPSHOT");
    ws.send(frame("RESUME", roomId, "sess-a", { lastSequenceNumber: 0 }));
    const snapshot = await snapshotPromise;
    expect(playerSteps(snapshot, "Alice")).toBe(1);
  });
});
