import { describe, expect, it, vi } from "vitest";
import { getPairStanding, startMatch } from "./client";

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

const started = { roomId: "r", matchId: "m", startPageId: 7, targetPageId: 9, wikiLanguage: "zh-tw" };

describe("a challenge link's race", () => {
  it("starts Solo on the link's two pages", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(started));
    await startMatch("solo", "zh-tw", fetchFn as unknown as typeof fetch, { race: { from: 7, to: 9 } });
    expect(fetchFn).toHaveBeenCalledWith("/api/solo/live?lang=zh-tw&from=7&to=9", {
      method: "POST",
      credentials: "same-origin",
    });
  });

  it("still sends the Custom Daily's key", async () => {
    const fetchFn = vi.fn(async () => jsonResponse(started));
    await startMatch("custom", "zh-tw", fetchFn as unknown as typeof fetch, { key: "a b" });
    expect(fetchFn).toHaveBeenCalledWith("/api/custom/start?lang=zh-tw&key=a%20b", expect.anything());
  });

  it("reads the race's board: everyone who raced the same two pages", async () => {
    const top = [{ rank: 1, name: "Mei", steps: 2, elapsedMs: 20_000, attempt: 1, you: false }];
    const fetchFn = vi.fn(async () => jsonResponse({ total: 3, you: null, top }));
    expect(await getPairStanding("zh-tw", { from: 7, to: 9 }, fetchFn as unknown as typeof fetch)).toEqual({
      mode: "pair",
      total: 3,
      you: null,
      top,
    });
    expect(fetchFn).toHaveBeenCalledWith("/api/solo/standing?lang=zh-tw&from=7&to=9", { credentials: "same-origin" });
  });

  it("gives up quietly on the board when the server can't say", async () => {
    const failing = vi.fn(async () => jsonResponse({}, 503));
    expect(await getPairStanding("en", { from: 1, to: 2 }, failing as unknown as typeof fetch)).toBeNull();
    const offline = vi.fn(async () => Promise.reject(new Error("offline")));
    expect(await getPairStanding("en", { from: 1, to: 2 }, offline as unknown as typeof fetch)).toBeNull();
  });
});
