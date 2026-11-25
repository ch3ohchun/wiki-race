import { describe, expect, it } from "vitest";
import { DEFAULT_USER_AGENT, WikipediaClient, type WikiRequestInit, wikiTarget } from "./client";
import { extractInternalLinks, normalizeInternalTitle } from "./links";
import { createMockClient, createMockFetch } from "./mock";

/** Wrap the mock fetch to capture the init (headers) passed on each upstream call. */
function spyFetch() {
  const base = createMockFetch();
  const calls: { url: string; init?: WikiRequestInit }[] = [];
  const fetch = (url: string, init?: WikiRequestInit) => {
    calls.push(init === undefined ? { url } : { url, init });
    return base(url, init);
  };
  return { fetch, calls };
}

describe("link extraction", () => {
  it("keeps only main-namespace internal links, de-duplicated and ordered", async () => {
    const client = createMockClient("en");
    const result = await client.getArticle("Philosophy");
    expect(result.kind).toBe("article");
    if (result.kind !== "article") return;
    expect(result.article.links).toEqual(["Science", "Logic"]);
  });

  it("rejects external, namespaced and fragment links", () => {
    expect(normalizeInternalTitle("https://example.com")).toBeNull();
    expect(normalizeInternalTitle("./Category:Thought")).toBeNull();
    expect(normalizeInternalTitle("#section")).toBeNull();
    expect(normalizeInternalTitle("mailto:x@y.com")).toBeNull();
  });

  it("normalizes ./ , /wiki/ and underscores to a canonical title", () => {
    expect(normalizeInternalTitle("./Albert_Einstein")).toBe("Albert Einstein");
    expect(normalizeInternalTitle("/wiki/Albert_Einstein")).toBe("Albert Einstein");
    expect(extractInternalLinks('<a href="./A">A</a><a href="/wiki/B">B</a>')).toEqual(["A", "B"]);
  });
});

describe("WikipediaClient", () => {
  it("returns a sanitized article with cache key and metadata", async () => {
    const client = createMockClient("en");
    const result = await client.getArticle("Science");
    expect(result.kind).toBe("article");
    if (result.kind !== "article") return;
    const { article } = result;
    expect(article.pageId).toBe(200);
    expect(article.revisionId).toBe(2002);
    expect(article.cacheKey).toBe("en:200:2002");
    expect(article.links).toEqual(["Philosophy"]);
  });

  it("sanitizes fetched article HTML", async () => {
    const client = createMockClient("en");
    const result = await client.getArticle("Xss Test");
    expect(result.kind).toBe("article");
    if (result.kind !== "article") return;
    expect(result.article.html).not.toContain("<script");
    expect(result.article.html).not.toContain("onerror");
    expect(result.article.html.toLowerCase()).not.toContain("javascript:");
  });

  it("reports a redirect from fetchRaw without following it", async () => {
    const client = createMockClient("en");
    const result = await client.fetchRaw("Old Science");
    expect(result).toEqual({ kind: "redirect", from: "Old Science", to: "Science" });
  });

  it("follows redirects in getArticle", async () => {
    const client = createMockClient("en");
    const result = await client.getArticle("Old Science");
    expect(result.kind).toBe("article");
    if (result.kind !== "article") return;
    expect(result.article.title).toBe("Science");
    expect(result.article.pageId).toBe(200);
  });

  it("returns not_found for a missing page (404)", async () => {
    const client = createMockClient("en");
    const result = await client.fetchRaw("Does Not Exist");
    expect(result).toEqual({ kind: "not_found", title: "Does Not Exist" });
  });
});

describe("wikiTarget", () => {
  it("maps app wiki codes to a Wikipedia host + display variant", () => {
    expect(wikiTarget("en")).toEqual({ language: "en" });
    expect(wikiTarget("zh-tw")).toEqual({ language: "zh", variant: "zh-tw" });
    expect(wikiTarget("zh-cn")).toEqual({ language: "zh", variant: "zh-cn" });
    expect(wikiTarget("zh")).toEqual({ language: "zh" });
  });
});

describe("title → page id resolution", () => {
  it("resolves known titles, skips missing ones", async () => {
    const client = createMockClient("en");
    const map = await client.resolveTitles(["Science", "Logic", "Nonexistent"]);
    expect(map.get("Science")).toBe(200);
    expect(map.get("Logic")).toBe(300);
    expect(map.has("Nonexistent")).toBe(false);
  });

  it("returns an article's legal link page ids", async () => {
    const client = createMockClient("en");
    expect(await client.getArticleLinkIds(100)).toEqual([200, 300]); // Philosophy → Science, Logic
  });

  it("chunks title resolution into ≤50-title Action API requests", async () => {
    // Real articles can have hundreds of links; the Action API caps at 50/query.
    const { fetch, calls } = spyFetch();
    const client = new WikipediaClient({ language: "en", fetch });
    const titles = Array.from({ length: 120 }, (_, i) => `T${i}`);
    await client.resolveTitles(titles);
    const apiCalls = calls.filter((c) => c.url.includes("/w/api.php?") && c.url.includes("titles="));
    expect(apiCalls.length).toBe(3); // ceil(120 / 50)
  });

  it("fetchRawById resolves the id→title via the Action API, then fetches by title", async () => {
    // Wikipedia's REST API has no by-id HTML endpoint, so a by-id fetch must go
    // through a pageids resolution first (regression guard for the prod bug).
    const { fetch, calls } = spyFetch();
    const client = new WikipediaClient({ language: "en", fetch });
    const result = await client.fetchRawById(200); // Science
    expect(result.kind).toBe("article");
    if (result.kind === "article") expect(result.article.title).toBe("Science");
    expect(calls.some((c) => c.url.includes("pageids=200"))).toBe(true);
    expect(calls.some((c) => c.url.includes("/page/Science/with_html"))).toBe(true);
    expect(calls.some((c) => c.url.includes("/page/by-id/"))).toBe(false);
  });

  it("resolveTitles follows redirects to the canonical page id (zh traditional→simplified)", async () => {
    const fetchFn = async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({
          query: {
            redirects: [{ from: "哲學", to: "哲学" }],
            pages: [{ pageid: 999, title: "哲学" }],
          },
        }),
        text: async () => "",
      }) as unknown as import("./client").WikiHttpResponse;
    const client = new WikipediaClient({ language: "zh", fetch: fetchFn });
    const map = await client.resolveTitles(["哲學"]);
    expect(map.get("哲學")).toBe(999); // requested title → canonical id
  });

  it("resolvePageIds maps ids to titles and skips missing ones", async () => {
    const client = createMockClient("en");
    const map = await client.resolvePageIds([200, 999999]);
    expect(map.get(200)).toBe("Science");
    expect(map.has(999999)).toBe(false);
  });
});

describe("fetchParsedById (variant-converted article)", () => {
  type Resp = import("./client").WikiHttpResponse;
  function parseFetch(record?: string[]) {
    return (async (url: string) => {
      record?.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          parse: {
            title: "技术", // canonical (simplified)
            pageid: 26221,
            revid: 95643716,
            displaytitle:
              '<span lang="zh-Hant-TW"><span class="mw-page-title-main">技術</span></span>',
            text: '<div class="mw-parser-output"><p><a href="/wiki/%E6%A9%9F%E5%99%A8">機器</a> and <a href="/wiki/Help:%E7%B7%A8%E8%BC%AF">編輯</a></p></div>',
          },
        }),
        text: async () => "",
      } as unknown as Resp;
    }) as unknown as import("./client").FetchLike;
  }

  it("uses the (converted) displaytitle as the title and extracts canonical links", async () => {
    const urls: string[] = [];
    const client = new WikipediaClient({ language: "zh", variant: "zh-tw", fetch: parseFetch(urls) });
    const r = await client.fetchParsedById(26221);
    expect(r.kind).toBe("article");
    if (r.kind === "article") {
      expect(r.article.title).toBe("技術"); // from displaytitle, not canonical 技术
      expect(r.article.pageId).toBe(26221);
      expect(r.article.revisionId).toBe(95643716);
      expect(r.article.links).toContain("機器"); // main-namespace link kept
      expect(r.article.links).not.toContain("Help:編輯"); // namespaced dropped
    }
    expect(urls[0]).toContain("action=parse");
    expect(urls[0]).toContain("variant=zh-tw");
  });

  it("returns not_found when the API reports no such page", async () => {
    const fetch = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({ error: { code: "nosuchpageid" } }),
      text: async () => "",
    })) as unknown as import("./client").FetchLike;
    const client = new WikipediaClient({ language: "zh", variant: "zh-tw", fetch });
    expect((await client.fetchParsedById(9)).kind).toBe("not_found");
  });

  it("throws (retryable upstream failure) on any other API error, e.g. rate limiting", async () => {
    const fetch = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({ error: { code: "ratelimited" } }),
      text: async () => "",
    })) as unknown as import("./client").FetchLike;
    const client = new WikipediaClient({ language: "en", fetch });
    await expect(client.fetchParsedById(9)).rejects.toThrow(/ratelimited/);
  });
});

describe("legal links from action=parse prop=links", () => {
  function fetchWith(text: string, links: Array<{ ns: number; title: string; exists?: boolean }>) {
    return (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        parse: { title: "Page", pageid: 1, revid: 2, displaytitle: "Page", text, links },
      }),
      text: async () => "",
    })) as unknown as import("./client").FetchLike;
  }

  it("drops red links (Parsoid and legacy markup) and keeps ':' titles in namespace 0", async () => {
    const text =
      '<p><a href="/wiki/Mission:_Impossible">MI</a> ' +
      '<a href="/w/index.php?title=Nowhere&amp;action=edit&amp;redlink=1" class="new">Nowhere</a> ' +
      '<a href="./Ghost_town?action=edit&redlink=1" class="new">Ghost</a> ' +
      '<a href="/wiki/Deleted_page">gone</a> ' +
      '<a href="/wiki/File:Cat.jpg">img</a> ' +
      '<a href="/wiki/Help:Contents">help</a> ' +
      '<a href="/wiki/Science">Science</a></p>';
    const client = new WikipediaClient({
      language: "en",
      fetch: fetchWith(text, [
        { ns: 0, title: "Mission: Impossible", exists: true },
        { ns: 0, title: "Nowhere", exists: false },
        { ns: 0, title: "Ghost town", exists: false },
        { ns: 0, title: "Deleted page", exists: false },
        { ns: 12, title: "Help:Contents", exists: true },
        { ns: 0, title: "Science", exists: true },
      ]),
    });
    const r = await client.fetchParsedById(1);
    expect(r.kind === "article" && r.article.links).toEqual(["Mission: Impossible", "Science"]);
  });

  it("without prop=links, still drops red links and ':' titles", () => {
    const html =
      '<a href="/w/index.php?title=Nowhere&amp;action=edit&amp;redlink=1" class="new">x</a>' +
      '<a href="./Ghost?action=edit&redlink=1">y</a><a href="./Real">z</a><a href="./A:B">w</a>';
    expect(extractInternalLinks(html)).toEqual(["Real"]);
    expect(normalizeInternalTitle("/w/index.php?title=Foo")).toBeNull();
  });
});

describe("User-Agent (Wikimedia API policy)", () => {
  it("sends a descriptive User-Agent on every REST article request", async () => {
    const { fetch, calls } = spyFetch();
    const client = new WikipediaClient({ language: "en", fetch });
    await client.getArticleById(100);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call.init?.headers?.["User-Agent"]).toBe(DEFAULT_USER_AGENT);
    }
  });

  it("sends the display variant as Accept-Language on the article fetch only (not resolution)", async () => {
    const { fetch, calls } = spyFetch();
    const client = new WikipediaClient({ language: "zh", variant: "zh-tw", fetch });
    await client.fetchRawById(200); // resolvePageIds (Action API) → fetchRaw (REST)
    const rest = calls.find((c) => c.url.includes("/with_html"));
    const resolve = calls.find((c) => c.url.includes("/w/api.php"));
    expect(rest?.init?.headers?.["Accept-Language"]).toBe("zh-tw");
    expect(resolve?.init?.headers?.["Accept-Language"]).toBeUndefined();
  });

  it("sends the User-Agent on Action API title resolution, and honors an override", async () => {
    const custom = "WikiRace-test/9.9 (mailto:ops@example.com)";
    const { fetch, calls } = spyFetch();
    const client = new WikipediaClient({ language: "en", fetch, userAgent: custom });
    await client.resolveTitles(["Science", "Logic"]);
    const resolveCall = calls.find((c) => c.url.includes("/w/api.php"));
    expect(resolveCall).toBeDefined();
    expect(resolveCall?.init?.headers?.["User-Agent"]).toBe(custom);
    expect(resolveCall?.init?.headers?.["Api-User-Agent"]).toBe(custom);
  });
});

describe("what a page id is (pageKinds)", () => {
  it("tells articles from other pages and from ids that don't exist", async () => {
    const client = new WikipediaClient({
      language: "en",
      fetch: createMockFetch([
        { id: 1, revisionId: 1, title: "Steel" },
        { id: 2, revisionId: 1, title: "User:Someone", ns: 2 },
        { id: 3, revisionId: 1, title: "Draft:Seal", ns: 118 },
      ]),
    });
    const kinds = await client.pageKinds([1, 2, 3, 4]);
    expect(Object.fromEntries(kinds)).toEqual({ 1: "article", 2: "other", 3: "other", 4: "missing" });
  });
});

describe("title suggestions (searchArticles)", () => {
  const pages = [
    { id: 10, revisionId: 1, title: "Seal (emblem)" },
    { id: 11, revisionId: 1, title: "Seal" , disambiguation: true },
    { id: 12, revisionId: 1, title: "Sealing wax" },
    { id: 13, revisionId: 1, title: "Seal script", redirectTo: "Chinese seal script" },
    { id: 14, revisionId: 1, title: "Chinese seal script" },
    { id: 15, revisionId: 1, title: "Sealand", ns: 2 },
  ];

  it("offers the articles that start like the query, in search order: no disambiguation pages, redirects followed", async () => {
    const client = new WikipediaClient({ language: "en", fetch: createMockFetch(pages) });
    expect(await client.searchArticles("seal")).toEqual([
      { pageId: 10, title: "Seal (emblem)" },
      { pageId: 12, title: "Sealing wax" },
      { pageId: 14, title: "Chinese seal script" },
    ]);
  });

  it("falls back to a full-text search when no title starts that way", async () => {
    const client = new WikipediaClient({ language: "en", fetch: createMockFetch(pages) });
    expect(await client.searchArticles("wax")).toEqual([{ pageId: 12, title: "Sealing wax" }]);
    expect(await client.searchArticles("nothing like it")).toEqual([]);
  });

  it("shows a Chinese title in the reader's script", async () => {
    const fetch = async () => ({
      status: 200,
      ok: true,
      text: async () => "",
      json: async () => ({
        query: {
          pages: [
            { pageid: 7, ns: 0, title: "钢印", index: 1, varianttitles: { "zh-tw": "鋼印", "zh-cn": "钢印" } },
          ],
        },
      }),
    });
    const client = new WikipediaClient({ language: "zh", variant: "zh-tw", fetch });
    expect(await client.searchArticles("鋼")).toEqual([{ pageId: 7, title: "鋼印" }]);
  });

  it("asks Wikipedia for articles only, in one request when the prefix search has results", async () => {
    const { fetch, calls } = spyFetch();
    const client = new WikipediaClient({ language: "en", fetch });
    await client.searchArticles("Phil");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain("generator=prefixsearch");
    expect(calls[0]!.url).toContain("gpsnamespace=0");
    expect(calls[0]!.url).toContain("gpssearch=Phil");
  });

  it("fails loudly when Wikipedia doesn't answer, so the caller can say so", async () => {
    const client = new WikipediaClient({
      language: "en",
      fetch: async () => ({ status: 503, ok: false, text: async () => "", json: async () => ({}) }),
    });
    await expect(client.searchArticles("seal")).rejects.toThrow();
  });
});
