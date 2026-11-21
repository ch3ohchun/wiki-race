import { env } from "cloudflare:test";
import { type FetchLike, createMockFetch } from "@wikirace/wikipedia";
import { describe, expect, it } from "vitest";
import { type ArticleResponseBody, handleArticle } from "../src/article-proxy";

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
});
