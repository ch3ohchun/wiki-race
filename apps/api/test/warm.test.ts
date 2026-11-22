import { env } from "cloudflare:test";
import { type FetchLike, type MockPage, WikipediaClient, createMockFetch } from "@wikirace/wikipedia";
import { describe, expect, it } from "vitest";
import { articleCacheKey, handleArticle } from "../src/article-proxy";
import { WARM_INTERVAL_MS, soloWarmList, warmSlice, warmSoloSlice } from "../src/warm";

const PAGES: MockPage[] = [
  { id: 501, revisionId: 1, title: "Warm One", html: '<a href="./Warm_Two">2</a>' },
  { id: 502, revisionId: 1, title: "Warm Two", html: '<a href="./Warm_One">1</a>' },
];

function counting(pages: MockPage[]) {
  const base = createMockFetch(pages);
  const urls: string[] = [];
  const fetch: FetchLike = (url, init) => {
    urls.push(url);
    return base(url, init);
  };
  return { fetch, urls, client: () => new WikipediaClient({ language: "en", fetch }) };
}

describe("solo start-pool warmer", () => {
  it("covers every item exactly once per day of 10-minute runs", () => {
    for (const total of [0, 1, 143, 144, 145, 10_182]) {
      const seen = new Array<number>(total).fill(0);
      for (let run = 0; run < 144; run += 1) {
        const [start, end] = warmSlice(total, run * WARM_INTERVAL_MS);
        for (let i = start; i < end; i += 1) seen[i] = (seen[i] ?? 0) + 1;
      }
      expect(seen.every((n) => n === 1)).toBe(true);
    }
  });

  it("lists every supported language's pool", () => {
    const list = soloWarmList(["en", "ja"]);
    expect(list.some((i) => i.language === "en")).toBe(true);
    expect(list.some((i) => i.language === "ja")).toBe(true);
  });

  it("fetches cold pages, then leaves fresh ones alone", async () => {
    const items = [
      { language: "en", title: "Warm One" },
      { language: "en", title: "Warm Two" },
      { language: "en", title: "Not A Page" },
    ];
    const up = counting(PAGES);
    // A list this short is one item per run; three runs cover it.
    const pass = async () => {
      const total = { checked: 0, fetched: 0, failed: 0 };
      for (let run = 0; run < 3; run += 1) {
        const r = await warmSoloSlice(env, run * WARM_INTERVAL_MS, up.fetch, items, up.client);
        total.checked += r.checked;
        total.fetched += r.fetched;
        total.failed += r.failed;
      }
      return total;
    };
    expect(await pass()).toEqual({ checked: 2, fetched: 2, failed: 0 }); // "Not A Page" is skipped
    expect(await env.CACHE.get(articleCacheKey("en", 501))).not.toBeNull();

    const parses = up.urls.filter((u) => u.includes("action=parse")).length;
    expect(await pass()).toEqual({ checked: 2, fetched: 0, failed: 0 });
    expect(up.urls.filter((u) => u.includes("action=parse")).length).toBe(parses);
  });

  it("refreshes a page cached by play (no fetch time recorded)", async () => {
    // A copy written the old way (no metadata) counts as due for a refresh.
    await env.CACHE.put(articleCacheKey("en", 502), JSON.stringify({ links: [] }));
    const up = counting(PAGES);
    const result = await warmSoloSlice(env, 0, up.fetch, [{ language: "en", title: "Warm Two" }], up.client);
    expect(result.fetched).toBe(1);
    const res = await handleArticle(env, "en", 502, up.fetch);
    expect(((await res.json()) as { links: string[] }).links).toEqual(["Warm One"]);
  });
});
