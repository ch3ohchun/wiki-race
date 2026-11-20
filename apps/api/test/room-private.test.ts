import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

interface Msg {
  type: string;
  payload: Record<string, unknown>;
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

function joinFrame(roomId: string, inviteCode: string, session: string, displayName: string): string {
  return JSON.stringify({
    type: "JOIN_ROOM",
    protocolVersion: 1,
    matchId: roomId,
    playerSession: session,
    actionId: crypto.randomUUID(),
    expectedStateVersion: 0,
    payload: { inviteCode, displayName },
  });
}

function readyFrame(roomId: string, session: string): string {
  return JSON.stringify({
    type: "READY",
    protocolVersion: 1,
    matchId: roomId,
    playerSession: session,
    actionId: crypto.randomUUID(),
    expectedStateVersion: 0,
    payload: { ready: true },
  });
}

function navFrame(roomId: string, session: string, fromPageId: number, toPageId: number): string {
  return JSON.stringify({
    type: "NAVIGATE",
    protocolVersion: 1,
    matchId: roomId,
    playerSession: session,
    actionId: crypto.randomUUID(),
    expectedStateVersion: 0,
    payload: { fromPageId, toPageId },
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
  expect(res.status).toBe(200);
  return (await res.json()) as { roomId: string; inviteCode: string };
}

describe("private room: create → join → ready → start", () => {
  it("runs the full flow and starts the match for both players", async () => {
    const { roomId, inviteCode } = await createRoom();
    expect(roomId).toMatch(/^[0-9a-f-]{36}$/);
    expect(inviteCode).toMatch(/^[A-Z2-9]{8}$/);

    // Invite code resolves to the room id.
    const joinRes = await SELF.fetch("https://wikirace.test/api/rooms/join", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inviteCode }),
    });
    expect(((await joinRes.json()) as { roomId: string }).roomId).toBe(roomId);

    const alice = await connect(roomId);
    const bob = await connect(roomId);
    const aliceStarted = waitForType(alice, "MATCH_STARTED");
    const bobStarted = waitForType(bob, "MATCH_STARTED");

    alice.send(joinFrame(roomId, inviteCode, "sess-a", "Alice"));
    bob.send(joinFrame(roomId, inviteCode, "sess-b", "Bob"));
    alice.send(readyFrame(roomId, "sess-a"));
    bob.send(readyFrame(roomId, "sess-b"));

    const [started] = await Promise.all([aliceStarted, bobStarted]);
    expect(started.payload.startPageId).toBe(1);
    expect(started.payload.targetPageId).toBe(4);
    expect(typeof started.payload.startedAt).toBe("number");
  });

  it("rejects a join with a bad invite code", async () => {
    const { roomId } = await createRoom();
    const ws = await connect(roomId);
    const error = waitForType(ws, "ERROR");
    ws.send(joinFrame(roomId, "WRONGCOD", "sess-x", "Mallory"));
    expect((await error).payload.code).toBe("BAD_INVITE");
  });

  it("broadcasts PLAYER_PROGRESS to the opponent on a navigation", async () => {
    const { roomId, inviteCode } = await createRoom();
    const alice = await connect(roomId);
    const bob = await connect(roomId);
    const started = Promise.all([
      waitForType(alice, "MATCH_STARTED"),
      waitForType(bob, "MATCH_STARTED"),
    ]);

    alice.send(joinFrame(roomId, inviteCode, "sess-a", "Alice"));
    bob.send(joinFrame(roomId, inviteCode, "sess-b", "Bob"));
    alice.send(readyFrame(roomId, "sess-a"));
    bob.send(readyFrame(roomId, "sess-b"));
    await started;

    const bobSeesProgress = waitForType(bob, "PLAYER_PROGRESS");
    alice.send(navFrame(roomId, "sess-a", 1, 2)); // demo puzzle: 1 -> 2 is legal
    const progress = await bobSeesProgress;
    expect(progress.payload.steps).toBe(1);
    expect(progress.payload.currentPageId).toBe(2);
  });
});
