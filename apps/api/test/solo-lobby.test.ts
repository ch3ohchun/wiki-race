import { SELF, env } from "cloudflare:test";
import { type FetchLike, type MockPage, WikipediaClient, createMockFetch } from "@wikirace/wikipedia";
import { describe, expect, it } from "vitest";
import { articleCacheKey } from "../src/article-proxy";
import { poolFor } from "../src/content";
import {
  articleKindKey,
  drawPoolPages,
  loadNamedRace,
  modeForVia,
  searchQuery,
  searchTitles,
} from "../src/solo-race";

const BASE = "https://wikirace.test";

/** A mock Wikipedia that counts the requests made to it. */
function counted(pages: MockPage[]) {
  const base = createMockFetch(pages);
  const counter = { calls: 0 };
  const fetch: FetchLike = async (url, init) => {
    counter.calls += 1;
    return base(url, init);
  };
  return { fetch, counter, client: new WikipediaClient({ language: "en", fetch }) };
}

const yes = async () => true;
const no = async () => false;

const page = (id: number, title: string, extra: Partial<MockPage> = {}): MockPage => ({
  id,
  revisionId: 1,
  title,
  html: `<p>The <b>${title}</b> is something that has been written about at length.</p>`,
  ...extra,
});

// KV is shared by the tests of a file: each test races in its own language code.
describe("a race named by its two pages", () => {
  const pages = [
    page(1, "Seal"),
    page(2, "Steel"),
    page(3, "Old Steel", { redirectTo: "Steel" }),
    page(4, "User:Someone", { ns: 2 }),
    page(5, "Draft:Seal ring", { ns: 118 }),
  ];

  it("loads two articles, following redirects, and notes that they are articles", async () => {
    const { fetch, client } = counted(pages);
    const race = await loadNamedRace(env, "r1", { startPageId: 1, targetPageId: 3 }, { upstream: fetch, client, allowUpstream: yes });
    expect(race).toMatchObject({ startPageId: 1, targetPageId: 2, startTitle: "Seal", targetTitle: "Steel" });
    expect(await env.CACHE.get(articleKindKey("r1", 1))).toBe("article");
    expect(await env.CACHE.get(articleKindKey("r1", 2))).toBe("article");
  });

  it("asks Wikipedia nothing for pages already cached as articles", async () => {
    const first = counted(pages);
    await loadNamedRace(env, "r2", { startPageId: 1, targetPageId: 2 }, { upstream: first.fetch, client: first.client, allowUpstream: yes });
    const again = counted(pages);
    const race = await loadNamedRace(env, "r2", { startPageId: 1, targetPageId: 2 }, { upstream: again.fetch, client: again.client, allowUpstream: no });
    expect(race).toMatchObject({ startPageId: 1, targetPageId: 2 });
    expect(again.counter.calls).toBe(0);
  });

  it("refuses a user page, a draft, or a page that doesn't exist, as a page that can't be raced", async () => {
    for (const [i, [from, to]] of [[4, 2], [1, 5], [1, 99]].entries()) {
      const { fetch, client } = counted(pages);
      const race = await loadNamedRace(env, `r3${i}`, { startPageId: from!, targetPageId: to! }, { upstream: fetch, client, allowUpstream: yes });
      expect(race, `${from}→${to}`).toEqual({ status: 404, error: "race_page_missing" });
    }
  });

  it("refuses two ids of one article: a page and a redirect to it", async () => {
    const { fetch, client } = counted(pages);
    expect(await loadNamedRace(env, "r4", { startPageId: 2, targetPageId: 3 }, { upstream: fetch, client, allowUpstream: yes })).toEqual({
      status: 400,
      error: "bad_challenge",
    });
  });

  it("says Wikipedia isn't answering when it can't be asked, or doesn't answer", async () => {
    const { fetch, client } = counted(pages);
    expect(await loadNamedRace(env, "r5", { startPageId: 1, targetPageId: 2 }, { upstream: fetch, client, allowUpstream: no })).toEqual({
      status: 503,
      error: "race_unavailable",
    });
    const down: FetchLike = async () => ({ status: 503, ok: false, json: async () => ({}), text: async () => "" });
    const broken = new WikipediaClient({ language: "en", fetch: down });
    expect(await loadNamedRace(env, "r6", { startPageId: 1, targetPageId: 2 }, { upstream: down, client: broken, allowUpstream: yes })).toEqual({
      status: 503,
      error: "race_unavailable",
    });
  });

  it("records the game under how the race was chosen", () => {
    expect(modeForVia("dice")).toBe("solo");
    expect(modeForVia("pick")).toBe("pick");
    expect(modeForVia("boat")).toBe("boat");
    expect(modeForVia(null)).toBe("challenge"); // a friend's link
    expect(modeForVia("anything")).toBe("challenge");
  });
});

describe("the dice", () => {
  // rand() = 0 draws the pool's first two titles (pickTwoDistinct skips the first for the second).
  const pool = poolFor("en");
  const pages = [page(501, pool[0]!), page(502, pool[1]!)];

  it("draws two different articles of the curated pool, and notes they are articles", async () => {
    const { client } = counted(pages);
    const drawn = await drawPoolPages(env, "d1", 2, null, { rand: () => 0, allowUpstream: yes, client });
    expect(drawn).toEqual([
      { pageId: 501, title: pool[0] },
      { pageId: 502, title: pool[1] },
    ]);
    expect(await env.CACHE.get(articleKindKey("d1", 501))).toBe("article");
  });

  it("draws one page for one field, never the other field's page", async () => {
    const { client } = counted(pages);
    expect(await drawPoolPages(env, "d2", 1, null, { rand: () => 0, allowUpstream: yes, client })).toEqual([
      { pageId: 501, title: pool[0] },
    ]);
    // The only page this draw can land on is the excluded one: no draw.
    expect(await drawPoolPages(env, "d2", 1, 501, { rand: () => 0, allowUpstream: yes, client })).toBeNull();
  });

  it("shows a page under its article's title when the article is cached (e.g. the reader's script)", async () => {
    const { client } = counted(pages);
    await env.CACHE.put(articleCacheKey("d3", 501), JSON.stringify({ pageId: 501, title: "Shown title" }));
    const drawn = await drawPoolPages(env, "d3", 2, null, { rand: () => 0, allowUpstream: yes, client });
    expect(drawn?.[0]).toEqual({ pageId: 501, title: "Shown title" });
  });

  it("asks Wikipedia only for titles the cache doesn't know, and only when this client may", async () => {
    const { client, counter } = counted(pages);
    expect(await drawPoolPages(env, "d4", 2, null, { rand: () => 0, allowUpstream: no, client })).toBeNull();
    expect(counter.calls).toBe(0);
    await drawPoolPages(env, "d4", 2, null, { rand: () => 0, allowUpstream: yes, client });
    const after = counter.calls;
    await drawPoolPages(env, "d4", 2, null, { rand: () => 0, allowUpstream: no, client });
    expect(counter.calls).toBe(after); // known now
  });
});

describe("title suggestions", () => {
  const pages = [page(1, "Seal"), page(2, "Sealing wax"), page(3, "Seal", { id: 3, title: "Seals", disambiguation: true })];

  it("tidies what was typed, and refuses what can't be a title", () => {
    expect(searchQuery("  seal   ring ")).toBe("seal ring");
    expect(searchQuery("")).toBeNull();
    expect(searchQuery("   ")).toBeNull();
    expect(searchQuery(null)).toBeNull();
    expect(searchQuery("x".repeat(65))).toBeNull();
    expect(searchQuery(`a${String.fromCharCode(0)}b`)).toBeNull();
  });

  it("suggests articles, keeps the answer for the same letters, and needs no upstream for them again", async () => {
    const { client, counter } = counted(pages);
    expect(await searchTitles(env, "s1", "seal", { client, allowUpstream: yes })).toEqual([
      { pageId: 1, title: "Seal" },
      { pageId: 2, title: "Sealing wax" },
    ]);
    const after = counter.calls;
    expect(await searchTitles(env, "s1", "Seal", { client, allowUpstream: no })).toHaveLength(2);
    expect(counter.calls).toBe(after);
  });

  it("is busy when the client may not ask Wikipedia now, and failed when Wikipedia doesn't answer", async () => {
    const { client } = counted(pages);
    expect(await searchTitles(env, "s2", "seal", { client, allowUpstream: no })).toBe("busy");
    const down = new WikipediaClient({
      language: "en",
      fetch: async () => ({ status: 503, ok: false, json: async () => ({}), text: async () => "" }),
    });
    expect(await searchTitles(env, "s3", "seal", { client: down, allowUpstream: yes })).toBe("failed");
  });

  it("refuses an empty or unsupported search", async () => {
    expect((await SELF.fetch(`${BASE}/api/solo/search?lang=en&q=%20`)).status).toBe(400);
    expect((await SELF.fetch(`${BASE}/api/solo/search?lang=xx&q=seal`)).status).toBe(400);
    expect((await SELF.fetch(`${BASE}/api/solo/draw?lang=xx`)).status).toBe(400);
  });
});

describe("a Solo page start is recorded under how its race was chosen", () => {
  const LANG = "id"; // no other test starts games on these pages in this language

  async function newSession(): Promise<{ cookie: string; userId: string }> {
    const res = await SELF.fetch(`${BASE}/api/session`);
    const cookie = (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
    const body = (await res.json()) as { user: { id: string } };
    return { cookie, userId: body.user.id };
  }

  async function cacheArticle(pageId: number, title: string): Promise<void> {
    await env.CACHE.put(
      articleCacheKey(LANG, pageId),
      JSON.stringify({
        pageId,
        revisionId: 1,
        language: LANG,
        title,
        html: `<p><b>${title}</b> adalah sesuatu yang sering ditulis orang.</p>`,
        links: [],
        redirectedFrom: null,
      }),
    );
    await env.CACHE.put(articleKindKey(LANG, pageId), "article");
  }

  it("dice, a typed pick, a boat, or a friend's link", async () => {
    await cacheArticle(8101, "Stempel");
    await cacheArticle(8102, "Baja");
    const { cookie } = await newSession();
    for (const [via, mode] of [["dice", "solo"], ["pick", "pick"], ["boat", "boat"], ["", "challenge"]] as const) {
      const res = await SELF.fetch(`${BASE}/api/solo/live?lang=${LANG}&from=8101&to=8102${via ? `&via=${via}` : ""}`, {
        method: "POST",
        headers: { Cookie: cookie },
      });
      expect(res.status, via).toBe(200);
      expect(((await res.json()) as { mode: string }).mode, via).toBe(mode);
    }
  });

  it("says which kind of trouble a link is in", async () => {
    const { cookie } = await newSession();
    const res = await SELF.fetch(`${BASE}/api/solo/live?lang=${LANG}&from=8101&to=8101`, {
      method: "POST",
      headers: { Cookie: cookie },
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "bad_challenge" });
  });
});
