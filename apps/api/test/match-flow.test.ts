import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

interface Msg {
  type: string;
  payload: Record<string, unknown>;
}

async function session(): Promise<{ cookie: string; userId: string }> {
  const res = await SELF.fetch("https://wikirace.test/api/session");
  const cookie = (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
  const { user } = (await res.json()) as { user: { id: string } };
  return { cookie, userId: user.id };
}

async function matchJoin(cookie: string): Promise<{ status: string; ticket?: string; roomId?: string }> {
  const res = await SELF.fetch("https://wikirace.test/api/match/join?lang=en", {
    method: "POST",
    headers: { Cookie: cookie },
  });
  return (await res.json()) as { status: string; ticket?: string; roomId?: string };
}

async function matchPoll(cookie: string, ticket: string): Promise<{ status: string; roomId?: string }> {
  const res = await SELF.fetch("https://wikirace.test/api/match/poll", {
    method: "POST",
    headers: { Cookie: cookie, "content-type": "application/json" },
    body: JSON.stringify({ ticket }),
  });
  return (await res.json()) as { status: string; roomId?: string };
}

async function connect(roomId: string): Promise<WebSocket> {
  const res = await SELF.fetch(`https://wikirace.test/rooms/${roomId}/connect`, {
    headers: { Upgrade: "websocket" },
  });
  const ws = res.webSocket;
  if (!ws) throw new Error(`no webSocket (status ${res.status})`);
  ws.accept();
  return ws;
}

function waitForType(ws: WebSocket, type: string, timeoutMs = 4000): Promise<Msg> {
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

function frame(type: string, roomId: string, userId: string, payload: unknown): string {
  return JSON.stringify({
    type,
    protocolVersion: 1,
    matchId: roomId,
    playerSession: userId,
    actionId: crypto.randomUUID(),
    expectedStateVersion: 0,
    payload,
  });
}

describe("matched game full flow", () => {
  it("queue → matched room → ready → play → finish", async () => {
    const alice = await session();
    const bob = await session();

    const joinA = await matchJoin(alice.cookie);
    expect(joinA.status).toBe("waiting");
    const joinB = await matchJoin(bob.cookie);
    expect(joinB.status).toBe("matched");
    const roomId = joinB.roomId!;

    const pollA = await matchPoll(alice.cookie, joinA.ticket!);
    expect(pollA).toEqual({ status: "matched", roomId });

    const a = await connect(roomId);
    const b = await connect(roomId);
    const started = Promise.all([waitForType(a, "MATCH_STARTED"), waitForType(b, "MATCH_STARTED")]);

    a.send(frame("JOIN_ROOM", roomId, alice.userId, { inviteCode: "", displayName: "Alice" }));
    b.send(frame("JOIN_ROOM", roomId, bob.userId, { inviteCode: "", displayName: "Bob" }));
    a.send(frame("READY", roomId, alice.userId, { ready: true }));
    b.send(frame("READY", roomId, bob.userId, { ready: true }));
    await started;

    const finished = Promise.all([
      waitForType(a, "MATCH_FINISHED"),
      waitForType(b, "MATCH_FINISHED"),
    ]);
    // demo-en puzzle: 1 -> 2 -> 4
    a.send(frame("NAVIGATE", roomId, alice.userId, { fromPageId: 1, toPageId: 2 }));
    b.send(frame("NAVIGATE", roomId, bob.userId, { fromPageId: 1, toPageId: 2 }));
    a.send(frame("NAVIGATE", roomId, alice.userId, { fromPageId: 2, toPageId: 4 }));
    b.send(frame("NAVIGATE", roomId, bob.userId, { fromPageId: 2, toPageId: 4 }));

    const [finishA] = await finished;
    expect((finishA.payload.results as unknown[]).length).toBe(2);
  });
});
