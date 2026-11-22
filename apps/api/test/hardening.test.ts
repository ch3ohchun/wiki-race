import { SELF, env } from "cloudflare:test";
import { type FetchLike, type MockPage, createMockFetch } from "@wikirace/wikipedia";
import { describe, expect, it } from "vitest";
import { articleCacheKey, handleArticle } from "../src/article-proxy";
import type { Env } from "../src/env";
import worker, { handlePrefetch } from "../src/index";

/** A mock Wikipedia that records every upstream request. */
function counting(pages: MockPage[]) {
  const calls: string[] = [];
  const base = createMockFetch(pages);
  const fetch: FetchLike = async (url, init) => {
    calls.push(url);
    return base(url, init);
  };
  return { calls, fetch };
}

async function cacheArticle(id: number, title: string, links: string[]): Promise<void> {
  await env.CACHE.put(
    articleCacheKey("en", id),
    JSON.stringify({ pageId: id, revisionId: 1, language: "en", title, html: "<p>x</p>", links, redirectedFrom: null }),
  );
}

describe("upstream budget: how many Wikipedia fetches one client can cause", () => {
  it("answers 429 instead of fetching when the budget is spent, but always serves cached pages", async () => {
    const { calls, fetch } = counting([{ id: 5001, revisionId: 1, title: "Budget Page", html: "<p>x</p>" }]);

    const denied = await handleArticle(env, "en", 5001, fetch, { beforeUpstream: async () => false });
    expect(denied.status).toBe(429);
    expect(calls).toEqual([]);

    const fetched = await handleArticle(env, "en", 5001, fetch, { beforeUpstream: async () => true });
    expect(fetched.status).toBe(200);
    const made = calls.length;

    const cached = await handleArticle(env, "en", 5001, fetch, { beforeUpstream: async () => false });
    expect(cached.status).toBe(200);
    expect(cached.headers.get("X-Cache")).toBe("HIT");
    expect(calls.length).toBe(made);
  });
});

describe("prefetch only warms links of the page the player is on", () => {
  const FROM = 6001;
  const request = (title: string, from?: number) =>
    new Request(
      `https://wikirace.test/api/prefetch/en/${encodeURIComponent(title)}${from === undefined ? "" : `?from=${from}`}`,
    );

  it("needs to know which page it prefetches from", async () => {
    const { calls, fetch } = counting([]);
    const res = await handlePrefetch(request("Science"), env, "en", "Science", fetch);
    expect(res.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("refuses a title that isn't a link on that page, without asking Wikipedia", async () => {
    await cacheArticle(FROM, "From Page", ["Science"]);
    const { calls, fetch } = counting([]);
    const res = await handlePrefetch(request("Anything Else", FROM), env, "en", "Anything%20Else", fetch);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_a_link" });
    expect(calls).toEqual([]);
  });

  it("refuses when the page it prefetches from isn't one the server has served", async () => {
    const { calls, fetch } = counting([]);
    const res = await handlePrefetch(request("Science", 6999), env, "en", "Science", fetch);
    expect(res.status).toBe(404);
    expect(calls).toEqual([]);
  });

  it("serves a link of that page", async () => {
    await cacheArticle(FROM, "From Page", ["Linked Page"]);
    await env.CACHE.put("title:v2:en:Linked Page", "6002"); // title-cache entry
    await cacheArticle(6002, "Linked Page", []);
    const { calls, fetch } = counting([]);
    const res = await handlePrefetch(request("Linked Page", FROM), env, "en", "Linked%20Page", fetch);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { title: string }).title).toBe("Linked Page");
    expect(calls).toEqual([]);
  });
});

describe("head-to-head switch (MULTIPLAYER=off while the UI hides it)", () => {
  const ROOM_WS = "/rooms/0b6a1c1e-1111-4222-8333-444455556666/connect";

  it("closes the friend-room, Quick Match and room WebSocket endpoints", async () => {
    const off = { ...env, MULTIPLAYER: "off" } as Env;
    const routes: Array<[string, string]> = [
      ["POST", "/api/rooms"],
      ["POST", "/api/rooms/join"],
      ["POST", "/api/match/join"],
      ["POST", "/api/match/poll"],
      ["GET", ROOM_WS],
    ];
    for (const [method, path] of routes) {
      const res = await worker.fetch(new Request(`https://wikirace.test${path}`, { method }), off);
      expect(res.status, path).toBe(404);
      expect(await res.json()).toEqual({ error: "multiplayer_disabled" });
    }
  });

  it("leaves them open when unset (tests, local dev)", async () => {
    const res = await worker.fetch(new Request(`https://wikirace.test${ROOM_WS}`), env as Env);
    expect(res.status).toBe(426); // asks for a WebSocket upgrade: the route is live
  });
});

describe("security headers", () => {
  it("are added to the Worker's responses", async () => {
    const res = await SELF.fetch("https://wikirace.test/health");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
  });

  it("keep scripts and framing out of the Worker's own HTML pages", async () => {
    const res = await SELF.fetch("https://wikirace.test/c/2026-11-21");
    const csp = res.headers.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
  });
});
