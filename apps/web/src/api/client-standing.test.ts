import { describe, expect, it, vi } from "vitest";
import { getStanding, saveDisplayName } from "./client";

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

describe("standing and name", () => {
  it("reads today's Daily board", async () => {
    const top = [{ rank: 1, name: "Mei", steps: 2, elapsedMs: 20_000, you: false }];
    const fetchFn = vi.fn(async () =>
      jsonResponse({ total: 5, you: { rank: 2, steps: 3, elapsedMs: 30_000, thisRun: true }, top }),
    );
    expect(await getStanding("daily", "zh-tw", 3, fetchFn)).toEqual({
      mode: "daily",
      total: 5,
      you: { rank: 2, steps: 3, elapsedMs: 30_000, thisRun: true },
      top,
    });
    expect(fetchFn).toHaveBeenCalledWith("/api/daily/standing?lang=zh-tw", { credentials: "same-origin" });
  });

  it("reads today's Custom Daily board from its own endpoint", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ total: 2, you: null, top: [] }));
    expect(await getStanding("custom", "ja", 3, fetchFn)).toEqual({ mode: "custom", total: 2, you: null, top: [] });
    expect(fetchFn).toHaveBeenCalledWith("/api/custom/standing?lang=ja", { credentials: "same-origin" });
  });

  it("reads Politics' same-start comparison", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ percentile: null, others: 0 }));
    expect(await getStanding("politics", "en", 4, fetchFn)).toEqual({ mode: "politics", percentile: null, others: 0 });
    expect(fetchFn).toHaveBeenCalledWith("/api/politics/percentile?lang=en&steps=4", { credentials: "same-origin" });
  });

  it("gives up quietly when the server can't say", async () => {
    expect(await getStanding("daily", "en", 1, vi.fn(async () => jsonResponse({}, 503)))).toBeNull();
    expect(
      await getStanding("daily", "en", 1, vi.fn(async () => Promise.reject(new Error("offline")))),
    ).toBeNull();
  });

  it("sends the chosen name once per visit, and again only when it changes", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ name: "Mei" }));
    await saveDisplayName("Mei", fetchFn);
    await saveDisplayName("Mei", fetchFn);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn).toHaveBeenCalledWith("/api/session/name", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Mei" }),
    });
    await saveDisplayName("Mei Lin", fetchFn);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("tries again next time if saving the name failed", async () => {
    const failing = vi.fn(async () => jsonResponse({ error: "rate_limited" }, 429));
    await saveDisplayName("Kai", failing);
    await saveDisplayName("Kai", failing);
    expect(failing).toHaveBeenCalledTimes(2);
  });
});
