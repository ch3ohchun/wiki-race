import { SELF, env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { MatchmakerDO } from "../src/matchmaker-do";

interface Msg {
  type: string;
  payload: Record<string, unknown>;
}

const DEMO_CHALLENGE = {
  startPageId: 1,
  targetPageId: 4,
  wikiLanguage: "en",
  rulesetVersion: "v1",
  links: [
    { pageId: 1, linkedPageIds: [2, 3] },
    { pageId: 2, linkedPageIds: [1, 4] },
    { pageId: 3, linkedPageIds: [4] },
    { pageId: 4, linkedPageIds: [] },
  ],
};

/**
 * Inject a deterministic room factory into the matchmaker singleton so the
 * matched flow is testable without hitting real Wikipedia (production builds a
 * live real-article challenge instead).
 */
async function injectDemoRoomFactory(): Promise<void> {
  const mm = env.MATCHMAKER.get(env.MATCHMAKER.idFromName("global"));
  await runInDurableObject(mm, (instance) => {
    (instance as unknown as MatchmakerDO).setRoomFactory(async () => {
      const roomId = crypto.randomUUID();
      const now = Date.now();
      const expiresAt = now + 3_600_000;
      await env.DB.prepare(
        "INSERT INTO rooms (id, invite_code_hash, room_type, host_user_id, status, created_at, expires_at) VALUES (?,?,?,?,?,?,?)",
      )
        .bind(roomId, `public:${roomId}`, "quick", null, "open", now, expiresAt)
        .run();
      const stub = env.ROOM.get(env.ROOM.idFromName(roomId));
      await stub.fetch(
        new Request(`https://room/${roomId}/init`, {
          method: "POST",
          body: JSON.stringify({
            inviteCodeHash: "",
            hostUserId: null,
            roomType: "quick",
            expiresAt,
            challenge: DEMO_CHALLENGE,
          }),
        }),
      );
      return roomId;
    });
  });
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
    await injectDemoRoomFactory();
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
