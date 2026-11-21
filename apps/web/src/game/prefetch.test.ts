import { afterEach, describe, expect, it } from "vitest";
import { _resetPrefetch, getPrefetched, prefetch } from "./prefetch";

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
});
