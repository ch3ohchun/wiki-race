import { afterEach, describe, expect, it, vi } from "vitest";
import { _resetPrefetch, cancelQueued, getPrefetched, prefetch } from "./prefetch";

const article = (pageId: number, title: string) => ({
  pageId, title, language: "en", html: "", links: [], revisionId: 1, redirectedFrom: null,
});

function fetchReturning(body: unknown, record?: { calls: number }) {
  return (async () => {
    if (record) record.calls += 1;
    return { ok: true, json: async () => body } as unknown as Response;
  }) as unknown as typeof fetch;
}

afterEach(() => _resetPrefetch());

describe("prefetch", () => {
  it("fetches and caches an article, readable synchronously afterwards", async () => {
    const a = article(5, "Science");
    expect(getPrefetched("en", "Science")).toBeNull();
    await prefetch("en", "Science", fetchReturning(a));
    expect(getPrefetched("en", "Science")).toEqual(a);
  });

  it("tells the server which page the link is on (it only warms that page's links)", async () => {
    const urls: string[] = [];
    const recording = (async (url: string) => {
      urls.push(url);
      return { ok: true, json: async () => article(5, "Science") } as unknown as Response;
    }) as unknown as typeof fetch;
    await prefetch("en", "Science", recording, { from: 42 });
    expect(urls).toEqual(["/api/prefetch/en/Science?from=42"]);
  });

  it("de-duplicates: an already-fetched title is not fetched again", async () => {
    const rec = { calls: 0 };
    await prefetch("en", "Science", fetchReturning(article(5, "Science"), rec));
    await prefetch("en", "Science", fetchReturning(article(5, "Science"), rec));
    expect(rec.calls).toBe(1);
  });

  it("keys by language, so zh-tw and en are separate", async () => {
    await prefetch("en", "Water", fetchReturning(article(1, "Water")));
    await prefetch("zh-tw", "水", fetchReturning(article(2, "水")));
    expect(getPrefetched("en", "Water")?.pageId).toBe(1);
    expect(getPrefetched("zh-tw", "水")?.pageId).toBe(2);
    expect(getPrefetched("en", "水")).toBeNull();
  });

  it("swallows fetch failures (best-effort) and leaves the cache empty", async () => {
    const failing = (async () => {
      throw new Error("network");
    }) as unknown as typeof fetch;
    await prefetch("en", "Broken", failing);
    expect(getPrefetched("en", "Broken")).toBeNull();
  });

  it("does not throw when the response is not ok", async () => {
    const notOk = (async () => ({ ok: false, json: async () => ({}) }) as unknown as Response) as unknown as typeof fetch;
    await prefetch("en", "Missing", notOk);
    expect(getPrefetched("en", "Missing")).toBeNull();
  });

  it("cancelQueued drops not-yet-started prefetches (in-flight ones finish)", async () => {
    const started: string[] = [];
    const never = new Promise<never>(() => {});
    const slow = (async (url: string) => {
      started.push(decodeURIComponent(String(url).split("/").pop() ?? ""));
      return never;
    }) as unknown as typeof fetch;
    // 4 run at once (MAX_CONCURRENT); the 5th and 6th wait in the queue.
    for (const t of ["A", "B", "C", "D", "E", "F"]) void prefetch("en", t, slow);
    expect(started).toEqual(["A", "B", "C", "D"]);
    const dropped = prefetch("en", "E", slow); // de-duped: the queued promise
    cancelQueued();
    await dropped; // settles once dropped
    expect(started).toEqual(["A", "B", "C", "D"]);
    _resetPrefetch();
  });

  it("urgent prefetches jump the queue", async () => {
    const started: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const gated = (async (url: string) => {
      started.push(decodeURIComponent(String(url).split("/").pop() ?? ""));
      await gate;
      return { ok: false, json: async () => ({}) } as unknown as Response;
    }) as unknown as typeof fetch;
    for (const t of ["A", "B", "C", "D", "E", "F"]) void prefetch("en", t, gated);
    void prefetch("en", "Hovered", gated, { urgent: true });
    release();
    await vi.waitFor(() => expect(started.length).toBeGreaterThanOrEqual(5));
    expect(started[4]).toBe("Hovered");
    _resetPrefetch();
  });

  it("pauses prefetching after the server rate-limits it (429)", async () => {
    const rec = { calls: 0 };
    const throttled = (async () => {
      rec.calls += 1;
      return { ok: false, status: 429, json: async () => ({}) } as unknown as Response;
    }) as unknown as typeof fetch;
    await prefetch("en", "One", throttled);
    await prefetch("en", "Two", throttled); // paused: not sent
    expect(rec.calls).toBe(1);
    _resetPrefetch();
  });
});
