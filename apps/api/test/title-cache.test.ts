import { env } from "cloudflare:test";
import { WikipediaClient, createMockFetch } from "@wikirace/wikipedia";
import { describe, expect, it } from "vitest";
import { resolvePairCached, resolveTitleCached, resolveTitlesCached } from "../src/title-cache";

/** A mock-fixture client that counts upstream requests. */
function countingClient() {
  const base = createMockFetch();
  const counter = { calls: 0 };
  const client = new WikipediaClient({
    language: "en",
    fetch: async (url, init) => {
      counter.calls += 1;
      return base(url, init);
    },
  });
  return { client, counter };
}

// KV is shared across tests in a file, so each test uses its own language code
// (the cache key includes it) to stay independent.
describe("title → page id cache", () => {
  it("resolves live once, then serves from KV without upstream calls", async () => {
    const { client, counter } = countingClient();
    expect(await resolveTitleCached(env, "t1", "Science", client)).toBe(200);
    const after = counter.calls;
    expect(after).toBeGreaterThan(0);
    expect(await resolveTitleCached(env, "t1", "Science", client)).toBe(200);
    expect(counter.calls).toBe(after); // cache hit
  });

  it("caches a missing title as missing (no repeated upstream lookups)", async () => {
    const { client, counter } = countingClient();
    expect(await resolveTitleCached(env, "t2", "No Such Article Zzz", client)).toBeNull();
    const after = counter.calls;
    expect(await resolveTitleCached(env, "t2", "No Such Article Zzz", client)).toBeNull();
    expect(counter.calls).toBe(after);
  });

  it("only sends the uncached titles upstream", async () => {
    const { client, counter } = countingClient();
    await resolveTitleCached(env, "t3", "Science", client);
    const before = counter.calls;
    const map = await resolveTitlesCached(env, "t3", ["Science", "Philosophy"], client);
    expect(map.get("Science")).toBe(200);
    expect(map.get("Philosophy")).toBeDefined();
    expect(counter.calls).toBe(before + 1); // one query, for Philosophy only
  });

  it("resolves a pair, null when either side is missing", async () => {
    const { client } = countingClient();
    expect(await resolvePairCached(env, "t4", "Science", "Philosophy", client)).toEqual({
      startPageId: 200,
      targetPageId: expect.any(Number),
    });
    expect(await resolvePairCached(env, "t4", "Science", "No Such Article Zzz", client)).toBeNull();
  });

  it("still answers when KV is unavailable", async () => {
    const { client } = countingClient();
    const brokenKv = {
      get: async () => {
        throw new Error("kv down");
      },
      put: async () => {
        throw new Error("kv down");
      },
    } as unknown as KVNamespace;
    expect(await resolveTitleCached({ ...env, CACHE: brokenKv }, "t5", "Science", client)).toBe(200);
  });
});
