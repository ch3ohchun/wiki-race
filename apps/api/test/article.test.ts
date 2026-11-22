import { env } from "cloudflare:test";
import { type FetchLike, createMockFetch } from "@wikirace/wikipedia";
import { describe, expect, it } from "vitest";
import {
  type ArticleCacheMetadata,
  type ArticleResponseBody,
  articleCacheKey,
  handleArticle,
  isSupportedLanguage,
  linksFromCachedArticle,
  retryingFetch,
} from "../src/article-proxy";

async function body(res: Response): Promise<ArticleResponseBody> {
  return (await res.json()) as ArticleResponseBody;
}

describe("article proxy — GET /api/article/:lang/:pageId", () => {
  it("returns a sanitized article for a valid page id", async () => {
    const res = await handleArticle(env, "en", 200, createMockFetch()); // Science
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Cache")).toBe("MISS");
    const data = await body(res);
    expect(data.pageId).toBe(200);
    expect(data.title).toBe("Science");
    expect(data.links).toContain("Philosophy");
    expect(data.redirectedFrom).toBeNull();
  });

  it("follows a redirect and reports redirectedFrom", async () => {
    const res = await handleArticle(env, "en", 210, createMockFetch()); // Old Science -> Science
    expect(res.status).toBe(200);
    const data = await body(res);
    expect(data.title).toBe("Science");
    expect(data.redirectedFrom).toBe(210);
  });

  it("returns 404 for a missing page", async () => {
    const res = await handleArticle(env, "en", 999999, createMockFetch());
    expect(res.status).toBe(404);
  });

  it("serves a zh variant via the action=parse path (converted display)", async () => {
    // zh-tw → action=parse (the mock returns the fixture title as displaytitle).
    const res = await handleArticle(env, "zh-tw", 200, createMockFetch()); // Science fixture
    expect(res.status).toBe(200);
    const data = await body(res);
    expect(data.pageId).toBe(200);
    expect(data.title).toBe("Science");
    expect(data.links).toContain("Philosophy");
  });

  it("retries on upstream 429 and then succeeds", async () => {
    let calls = 0;
    const flaky: FetchLike = async (url) => {
      calls += 1;
      if (calls === 1) {
        return { status: 429, ok: false, json: async () => ({}), text: async () => "" };
      }
      return createMockFetch()(url);
    };
    const res = await handleArticle(env, "en", 300, flaky); // Logic
    expect(res.status).toBe(200);
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  it("serves a cache HIT on the second request without hitting upstream", async () => {
    // Uses page id 100 (unused by other tests) because KV is not isolated per test.
    const first = await handleArticle(env, "en", 100, createMockFetch());
    expect(first.headers.get("X-Cache")).toBe("MISS");

    const noUpstream: FetchLike = async () => {
      throw new Error("upstream should not be called on cache hit");
    };
    const second = await handleArticle(env, "en", 100, noUpstream);
    expect(second.status).toBe(200);
    expect(second.headers.get("X-Cache")).toBe("HIT");
  });

  it("still serves the article when the KV cache write fails", async () => {
    const failingKv = {
      get: async () => null,
      put: async () => {
        throw new Error("KV put() limit exceeded for the day.");
      },
    } as unknown as KVNamespace;
    const res = await handleArticle({ ...env, CACHE: failingKv }, "en", 200, createMockFetch());
    expect(res.status).toBe(200);
    expect((await body(res)).title).toBe("Science");
  });

  it("still serves the article when the KV cache read fails", async () => {
    const failingKv = {
      get: async () => {
        throw new Error("KV get() failed");
      },
      put: async () => undefined,
    } as unknown as KVNamespace;
    const res = await handleArticle({ ...env, CACHE: failingKv }, "en", 200, createMockFetch());
    expect(res.status).toBe(200);
  });
});

describe("retryingFetch backoff", () => {
  it("waits between retries, honoring a capped Retry-After", async () => {
    const waits: number[] = [];
    let calls = 0;
    const base: FetchLike = async () => {
      calls += 1;
      return {
        status: 429,
        ok: false,
        headers: { get: (n: string) => (n === "retry-after" && calls === 1 ? "60" : null) },
        json: async () => ({}),
        text: async () => "",
      } as unknown as Awaited<ReturnType<FetchLike>>;
    };
    const res = await retryingFetch(base, 3, async (ms) => {
      waits.push(ms);
    })("https://x");
    expect(res.status).toBe(429);
    expect(calls).toBe(3);
    // two waits (none after the last attempt): Retry-After 60s capped at 2s, then exponential 400ms
    expect(waits).toEqual([2000, 400]);
  });

  it("does not wait when the first attempt succeeds", async () => {
    const waits: number[] = [];
    const base: FetchLike = async () => ({ status: 200, ok: true, json: async () => ({}), text: async () => "" });
    await retryingFetch(base, 3, async (ms) => {
      waits.push(ms);
    })("https://x");
    expect(waits).toEqual([]);
  });
});

describe("language allowlist", () => {
  it("records when the article was fetched, and `refresh` bypasses the cached copy", async () => {
    let parses = 0;
    const counted: FetchLike = async (url) => {
      if (url.includes("action=parse")) parses += 1;
      return createMockFetch()(url);
    };
    await handleArticle(env, "en", 300, counted);
    const { metadata } = await env.CACHE.getWithMetadata<ArticleCacheMetadata>(articleCacheKey("en", 300));
    expect(typeof metadata?.fetchedAt).toBe("number");
    const before = parses;
    await handleArticle(env, "en", 300, counted); // HIT
    expect(parses).toBe(before);
    const res = await handleArticle(env, "en", 300, counted, { refresh: true });
    expect(res.headers.get("X-Cache")).toBe("MISS");
    expect(parses).toBe(before + 1);
  });

  it("reports a parse API error other than a missing page as upstream_error (503)", async () => {
    const limited: FetchLike = async () => ({
      status: 200,
      ok: true,
      json: async () => ({ error: { code: "ratelimited" } }),
      text: async () => "",
    });
    const res = await handleArticle(env, "en", 424242, limited);
    expect(res.status).toBe(503);
  });

  it("reads link lists back from a cached article, rejecting malformed ones", () => {
    expect(linksFromCachedArticle(JSON.stringify({ links: ["A", "B"] }))).toEqual(["A", "B"]);
    expect(linksFromCachedArticle(JSON.stringify({ links: [1] }))).toBeNull();
    expect(linksFromCachedArticle("not json")).toBeNull();
    expect(linksFromCachedArticle(null)).toBeNull();
  });

  it("accepts the served editions and rejects arbitrary ones", () => {
    for (const l of ["en", "zh-tw", "zh-CN", "ja", "de"]) expect(isSupportedLanguage(l)).toBe(true);
    for (const l of ["xx", "simple-wiki", "meta", "commons"]) expect(isSupportedLanguage(l)).toBe(false);
  });
});
