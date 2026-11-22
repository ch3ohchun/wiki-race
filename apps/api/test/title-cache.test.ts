import { env } from "cloudflare:test";
import { WikipediaClient, createMockFetch } from "@wikirace/wikipedia";
import { describe, expect, it } from "vitest";
import {
  peekTitleCached,
  resolvePairCached,
  resolveTitleCached,
  resolveTitlesCached,
} from "../src/title-cache";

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

  it("never caches a miss (a missing title is looked up again next time)", async () => {
    const { client, counter } = countingClient();
    expect(await resolveTitleCached(env, "t2", "No Such Article Zzz", client)).toBeNull();
    const after = counter.calls;
    expect(await resolveTitleCached(env, "t2", "No Such Article Zzz", client)).toBeNull();
    expect(counter.calls).toBeGreaterThan(after);
  });

  it("a junk variant of a title can't poison the real one", async () => {
    const { client, counter } = countingClient();
    // Control chars / BOM / padding: rejected without an upstream call or a cache write.
    for (const junk of ["Science\t", "Science\n", "\ufeffScience", " Science", "Science "]) {
      expect(await resolveTitleCached(env, "t6", junk, client)).toBeNull();
    }
    expect(counter.calls).toBe(0);
    expect(await resolveTitleCached(env, "t6", "Science", client)).toBe(200);
  });

  it("does not reject titles that legitimately contain ZWJ/ZWNJ", async () => {
    const { client, counter } = countingClient();
    await resolveTitleCached(env, "t7", "Family \u200d emoji", client);
    await resolveTitleCached(env, "t7", "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645", client);
    expect(counter.calls).toBe(2); // looked up, not rejected up front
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

  it("peek answers from KV only — a miss never goes upstream", async () => {
    const { client, counter } = countingClient();
    expect(await peekTitleCached(env, "peek", "Science")).toBeNull();
    await resolveTitleCached(env, "peek", "Science", client);
    const calls = counter.calls;
    expect(await peekTitleCached(env, "peek", "Science")).toBe(200);
    expect(await peekTitleCached(env, "peek", "Science\t")).toBeNull();
    expect(counter.calls).toBe(calls);
  });
});
