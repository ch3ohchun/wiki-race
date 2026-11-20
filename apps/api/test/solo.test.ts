import { SELF, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

interface AckBody {
  type: string;
  payload: { steps: number; currentPageId: number; accepted: boolean };
}

async function startSession(): Promise<{ cookie: string; userId: string }> {
  const res = await SELF.fetch("https://wikirace.test/api/session");
  const cookie = (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
  const { user } = (await res.json()) as { user: { id: string } };
  return { cookie, userId: user.id };
}

function post(path: string, cookie: string, body: unknown): Promise<Response> {
  return SELF.fetch(`https://wikirace.test${path}`, {
    method: "POST",
    headers: { Cookie: cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("solo mode", () => {
  it("walks start → 2 steps → target and records result + full path in D1", async () => {
    const { cookie, userId } = await startSession();

    const startRes = await post("/api/solo", cookie, { puzzleId: "demo-en" });
    expect(startRes.status).toBe(200);
    const start = (await startRes.json()) as {
      roomId: string;
      matchId: string;
      startPageId: number;
      targetPageId: number;
    };
    expect(start.startPageId).toBe(1);
    expect(start.targetPageId).toBe(4);

    // Step 1: 1 -> 2
    const n1 = (await (await post(`/api/solo/${start.roomId}/navigate`, cookie, {
      fromPageId: 1,
      toPageId: 2,
    })).json()) as AckBody;
    expect(n1.type).toBe("NAVIGATION_ACK");
    expect(n1.payload.steps).toBe(1);
    expect(n1.payload.currentPageId).toBe(2);

    // Step 2: 2 -> 4 (target)
    const n2 = (await (await post(`/api/solo/${start.roomId}/navigate`, cookie, {
      fromPageId: 2,
      toPageId: 4,
    })).json()) as AckBody;
    expect(n2.payload.steps).toBe(2);
    expect(n2.payload.currentPageId).toBe(4);

    // Reaching the target settles the solo match into D1.
    const player = await env.DB.prepare(
      "SELECT steps, result FROM match_players WHERE match_id = ? AND user_id = ?",
    )
      .bind(start.matchId, userId)
      .first<{ steps: number; result: string }>();
    expect(player?.steps).toBe(2);
    expect(player?.result).toBe("win");

    const { results } = await env.DB.prepare(
      "SELECT from_page_id, to_page_id FROM navigation_events WHERE match_id = ? ORDER BY sequence_number",
    )
      .bind(start.matchId)
      .all<{ from_page_id: number; to_page_id: number }>();
    expect(results.map((r) => [r.from_page_id, r.to_page_id])).toEqual([
      [1, 2],
      [2, 4],
    ]);
  });

  it("rejects an illegal solo move", async () => {
    const { cookie } = await startSession();
    const start = (await (await post("/api/solo", cookie, {})).json()) as { roomId: string };
    const res = (await (await post(`/api/solo/${start.roomId}/navigate`, cookie, {
      fromPageId: 1,
      toPageId: 4, // not linked from 1
    })).json()) as { type: string };
    expect(res.type).toBe("ERROR");
  });

  it("requires a session", async () => {
    const res = await SELF.fetch("https://wikirace.test/api/solo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(401);
  });
});
