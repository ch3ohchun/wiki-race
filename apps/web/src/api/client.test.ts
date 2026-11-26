import { describe, expect, it, vi } from "vitest";
import {
  ApiError,
  ensureSession,
  getArticle,
  getSession,
  matchJoin,
  matchPoll,
  navigate,
  PrefetchThrottled,
  prefetchArticle,
  saveDisplayName,
  startMatch,
} from "./client";

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe("api client", () => {
  it("startMatch posts to the mode-specific path and returns the start result", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        roomId: "r1",
        matchId: "m1",
        startPageId: 1,
        targetPageId: 9,
        wikiLanguage: "en",
        startTitle: "A",
        targetTitle: "B",
      }),
    );
    const res = await startMatch("politics", "en", fetchFn as unknown as typeof fetch);
    expect(fetchFn).toHaveBeenCalledWith(
      expect.stringContaining("/api/politics/start?lang=en"),
      expect.objectContaining({ method: "POST" }),
    );
    expect(res.roomId).toBe("r1");
    expect(res.targetTitle).toBe("B");
  });

  it("startMatch throws ApiError with the server error code on failure", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ error: "politics_unavailable" }, 404));
    await expect(startMatch("politics", "en", fetchFn as unknown as typeof fetch)).rejects.toMatchObject({
      status: 404,
      code: "politics_unavailable",
    });
  });

  it("saveDisplayName sends the owner key only when given one", async () => {
    const plain = vi.fn(async () => jsonResponse({ name: "Mei" }));
    await saveDisplayName("Mei", plain as unknown as typeof fetch);
    expect(plain).toHaveBeenCalledWith("/api/session/name", expect.objectContaining({ method: "POST" }));

    const keyed = vi.fn(async () => jsonResponse({ name: "ch3ohchun" }));
    await saveDisplayName("ch3ohchun", keyed as unknown as typeof fetch, "s3cret");
    expect(keyed).toHaveBeenCalledWith("/api/session/name?key=s3cret", expect.objectContaining({ method: "POST" }));
  });

  it("getArticle fetches by language + page id", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({ pageId: 5, title: "X", html: "<p/>", links: ["Y"], revisionId: 1, redirectedFrom: null }),
    );
    const article = await getArticle("en", 5, fetchFn as unknown as typeof fetch);
    expect(fetchFn).toHaveBeenCalledWith(
      expect.stringContaining("/api/article/en/5"),
      expect.anything(),
    );
    expect(article.title).toBe("X");
  });

  it("navigate sends toTitle + lang + fromPageId and returns the ack", async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({ type: "NAVIGATION_ACK", payload: { steps: 1, currentPageId: 2 } }),
    );
    const ack = await navigate(
      "r1",
      { fromPageId: 1, toTitle: "Y", language: "en" },
      fetchFn as unknown as typeof fetch,
    );
    const init = (fetchFn.mock.calls[0] as unknown[])[1] as RequestInit;
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.toTitle).toBe("Y");
    expect(body.lang).toBe("en");
    expect(body.fromPageId).toBe(1);
    expect(ack.type).toBe("NAVIGATION_ACK");
  });

  it("ensureSession hits /api/session", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({}));
    await ensureSession(fetchFn as unknown as typeof fetch);
    expect(fetchFn).toHaveBeenCalledWith(
      expect.stringContaining("/api/session"),
      expect.objectContaining({ credentials: "same-origin" }),
    );
  });

  it("ensureSession checks the session once per page load", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({}));
    await ensureSession(fetchFn as unknown as typeof fetch);
    await ensureSession(fetchFn as unknown as typeof fetch);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("ensureSession retries once on 401 (dead cookie cleared by the server)", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: "invalid_session" }, 401))
      .mockResolvedValueOnce(jsonResponse({ user: { id: "new" } }));
    await ensureSession(fetchFn as unknown as typeof fetch);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("ensureSession does not memoize a network failure", async () => {
    const fetchFn = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(jsonResponse({}));
    await expect(ensureSession(fetchFn as unknown as typeof fetch)).rejects.toThrow("offline");
    await ensureSession(fetchFn as unknown as typeof fetch);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("ensureSession fails (and is not memoized) when the server refuses, e.g. 429", async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: "rate_limited" }, 429))
      .mockResolvedValueOnce(jsonResponse({ user: { id: "u" } }));
    await expect(ensureSession(fetchFn as unknown as typeof fetch)).rejects.toThrow();
    await ensureSession(fetchFn as unknown as typeof fetch); // next game start tries again
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("navigate sends the caller's actionId so a retry is the same action", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ type: "NAVIGATION_ACK", payload: {} }));
    await navigate("room", { fromPageId: 1, toTitle: "X", language: "en", actionId: "act-1" }, fetchFn as unknown as typeof fetch);
    const init = (fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(String(init.body)).actionId).toBe("act-1");
  });

  it("prefetchArticle signals a 429 so the prefetcher can back off", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ error: "rate_limited" }, 429));
    await expect(prefetchArticle("en", "X", fetchFn as unknown as typeof fetch)).rejects.toBeInstanceOf(PrefetchThrottled);
  });

  it("exposes ApiError for callers to branch on", () => {
    expect(new ApiError(503, "x")).toBeInstanceOf(Error);
  });

  it("getSession returns the user id and display name", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ user: { id: "u1", displayName: "Guest 7" } }));
    const info = await getSession(fetchFn as unknown as typeof fetch);
    expect(info).toEqual({ userId: "u1", displayName: "Guest 7" });
  });

  it("matchJoin posts to /api/match/join with the language and returns the result", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ status: "waiting", ticket: "t1" }));
    const res = await matchJoin("zh-tw", fetchFn as unknown as typeof fetch);
    expect(fetchFn).toHaveBeenCalledWith(
      expect.stringContaining("/api/match/join?lang=zh-tw"),
      expect.objectContaining({ method: "POST" }),
    );
    expect(res).toEqual({ status: "waiting", ticket: "t1" });
  });

  it("matchPoll posts the ticket to /api/match/poll", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ status: "matched", roomId: "r1" }));
    const res = await matchPoll("t1", fetchFn as unknown as typeof fetch);
    const init = (fetchFn.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(JSON.parse(init.body as string)).toEqual({ ticket: "t1" });
    expect(res).toEqual({ status: "matched", roomId: "r1" });
  });
});
