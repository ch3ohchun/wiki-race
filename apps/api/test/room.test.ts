import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

interface Snapshot {
  type: string;
  payload: { players: { displayName: string }[] };
}

async function connect(roomId: string): Promise<WebSocket> {
  const res = await SELF.fetch(`https://wikirace.test/rooms/${roomId}/connect`, {
    headers: { Upgrade: "websocket" },
  });
  const ws = res.webSocket;
  if (!ws) throw new Error(`no webSocket in response (status ${res.status})`);
  ws.accept();
  return ws;
}

function joinFrame(roomId: string, session: string, displayName: string): string {
  return JSON.stringify({
    type: "JOIN_ROOM",
    protocolVersion: 1,
    matchId: roomId,
    playerSession: session,
    actionId: crypto.randomUUID(),
    expectedStateVersion: 0,
    payload: { inviteCode: "INVITE", displayName },
  });
}

/** Resolve with the first ROOM_SNAPSHOT that has at least `minPlayers` players. */
function waitForSnapshot(ws: WebSocket, minPlayers: number): Promise<Snapshot> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out waiting for snapshot")), 3000);
    ws.addEventListener("message", (event: MessageEvent) => {
      const msg = JSON.parse(event.data as string) as Snapshot;
      if (msg.type === "ROOM_SNAPSHOT" && msg.payload.players.length >= minPlayers) {
        clearTimeout(timer);
        resolve(msg);
      }
    });
  });
}

describe("RoomDO", () => {
  it("two clients joining the same room each receive a snapshot containing both players", async () => {
    const roomId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const alice = await connect(roomId);
    const bob = await connect(roomId);

    const aliceSnap = waitForSnapshot(alice, 2);
    const bobSnap = waitForSnapshot(bob, 2);

    alice.send(joinFrame(roomId, "sess-alice", "Alice"));
    bob.send(joinFrame(roomId, "sess-bob", "Bob"));

    const [a, b] = await Promise.all([aliceSnap, bobSnap]);

    expect(a.payload.players.map((p) => p.displayName).sort()).toEqual(["Alice", "Bob"]);
    expect(b.payload.players.map((p) => p.displayName).sort()).toEqual(["Alice", "Bob"]);
  });

  it("responds to PING with a snapshot", async () => {
    const roomId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const ws = await connect(roomId);
    ws.send(joinFrame(roomId, "sess-1", "Solo"));
    await waitForSnapshot(ws, 1);

    const pong = new Promise<Snapshot>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no PING reply")), 3000);
      ws.addEventListener("message", (event: MessageEvent) => {
        const msg = JSON.parse(event.data as string) as Snapshot;
        if (msg.type === "ROOM_SNAPSHOT") {
          clearTimeout(timer);
          resolve(msg);
        }
      });
    });
    ws.send(
      JSON.stringify({
        type: "PING",
        protocolVersion: 1,
        matchId: roomId,
        playerSession: "sess-1",
        payload: { clientTime: 1 },
      }),
    );
    expect((await pong).type).toBe("ROOM_SNAPSHOT");
  });
});
