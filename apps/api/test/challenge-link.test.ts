import { SELF, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { articleCacheKey } from "../src/article-proxy";
import { articleKindKey } from "../src/solo-race";

const BASE = "https://wikirace.test";
const LANG = "pt"; // no other test races these page ids in this language

async function newSession(): Promise<{ cookie: string; userId: string }> {
  const res = await SELF.fetch(`${BASE}/api/session`);
  const cookie = (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
  const body = (await res.json()) as { user: { id: string } };
  return { cookie, userId: body.user.id };
}

/** Put an article in the article cache, so a game can start on it without Wikipedia. */
async function cacheArticle(key: number, article: { pageId: number; title: string; html?: string }): Promise<void> {
  await env.CACHE.put(
    articleCacheKey(LANG, key),
    JSON.stringify({
      pageId: article.pageId,
      revisionId: 1,
      language: LANG,
      title: article.title,
      html: article.html ?? `<div class="mw-parser-output"><p>O <b>${article.title}</b> é um objeto que aparece em muitas histórias antigas.</p></div>`,
      links: [],
      redirectedFrom: key === article.pageId ? null : key,
    }),
  );
  // Known to be an article, so the race needn't ask Wikipedia what the page is.
  await env.CACHE.put(articleKindKey(LANG, article.pageId), "article");
}

function start(cookie: string, query: string): Promise<Response> {
  return SELF.fetch(`${BASE}/api/solo/live?lang=${LANG}${query}`, { method: "POST", headers: { Cookie: cookie } });
}

describe("a challenge link starts the same race", () => {
  beforeAll(async () => {
    await cacheArticle(7101, { pageId: 7101, title: "Selo" });
    await cacheArticle(7102, { pageId: 7102, title: "Aço" });
    await cacheArticle(7103, { pageId: 7102, title: "Aço" }); // 7103 redirects to Aço
  });

  it("starts a game on the link's two pages, with their titles and the target's summary", async () => {
    const { cookie } = await newSession();
    const res = await start(cookie, "&from=7101&to=7102");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      mode: "challenge",
      startPageId: 7101,
      targetPageId: 7102,
      wikiLanguage: LANG,
      startTitle: "Selo",
      targetTitle: "Aço",
      targetSummary: "O Aço é um objeto que aparece em muitas histórias antigas.",
    });
    expect((body.startArticle as { title: string }).title).toBe("Selo");
  });

  it("races to the article a redirect leads to", async () => {
    const { cookie } = await newSession();
    const body = (await (await start(cookie, "&from=7101&to=7103")).json()) as Record<string, unknown>;
    expect(body.targetPageId).toBe(7102);
  });

  it("refuses a link that isn't two different pages", async () => {
    const { cookie } = await newSession();
    for (const query of [
      "&from=7101&to=7101",
      "&from=x&to=7102",
      "&from=7101",
      "&from=-4&to=7102",
      "&from=1.5&to=7102",
      // Exotic numeric forms Number() would accept are not page ids.
      "&from=1e3&to=7102",
      "&from=0x10&to=7102",
      "&from=0o17&to=7102",
    ]) {
      const res = await start(cookie, query);
      expect(res.status, query).toBe(400);
      expect(await res.json()).toEqual({ error: "bad_challenge" });
    }
    // Two ids, one article: a page and a redirect to it.
    const res = await start(cookie, "&from=7102&to=7103");
    expect(res.status).toBe(400);
  });

  it("still draws a random race without a link", async () => {
    const { cookie } = await newSession();
    const res = await start(cookie, "");
    // The pool's pages aren't cached in tests: a draw either starts or says the pool is unavailable.
    expect([200, 503]).toContain(res.status);
    expect(((await res.json()) as { error?: string }).error).not.toBe("bad_challenge");
  });
});

describe("a Solo race's board", () => {
  const FROM = 7201;
  const TO = 7202;
  let me: { cookie: string; userId: string };

  async function seedUser(id: string, name = id): Promise<void> {
    await env.DB.prepare("INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?,?,?)")
      .bind(id, name, 0)
      .run();
  }

  /** One finished (or abandoned) game of a race. */
  async function seedRun(
    userId: string,
    run: { mode?: string; from?: number; to?: number; lang?: string; steps: number; ms: number | null; at: number },
  ): Promise<void> {
    const matchId = crypto.randomUUID();
    const finishedAt = run.ms === null ? null : run.at;
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO matches (id, mode, wiki_language, start_page_id, target_page_id, ruleset_version, status, started_at, finished_at) VALUES (?,?,?,?,?,?,?,?,?)",
      ).bind(matchId, run.mode ?? "solo", run.lang ?? LANG, run.from ?? FROM, run.to ?? TO, "v1", "finished", run.at - 60_000, run.at),
      env.DB.prepare(
        "INSERT INTO match_players (match_id, user_id, steps, elapsed_ms, finished_at, result, is_ranked) VALUES (?,?,?,?,?,?,?)",
      ).bind(matchId, userId, run.steps, run.ms, finishedAt, run.ms === null ? "dnf" : "win", 0),
    ]);
  }

  beforeAll(async () => {
    const t = Date.now() - 3_600_000;
    for (const id of ["ra", "rb", "rc", "rd", "re"]) await seedUser(id, id.toUpperCase());
    await seedRun("ra", { steps: 4, ms: 80_000, at: t });
    await seedRun("ra", { steps: 3, ms: 90_000, at: t + 1000 }); // ra's best: their 2nd finish
    await seedRun("rb", { mode: "challenge", steps: 3, ms: 50_000, at: t + 2000 }); // came by a challenge link
    await seedRun("rc", { mode: "politics", steps: 5, ms: 40_000, at: t + 3000 }); // a Politics run of the race counts
    await seedRun("rd", { steps: 2, ms: 200, at: t + 4000 }); // an inhuman pace: left out
    await seedRun("re", { steps: 1, ms: 30_000, at: t + 5000, mode: "daily" }); // the dailies have their own boards
    await seedRun("re", { steps: 1, ms: 30_000, at: t + 6000, to: 7299 }); // another race
    await seedRun("re", { steps: 1, ms: 30_000, at: t + 7000, lang: "ja" }); // another language
    await seedRun("re", { steps: 9, ms: null, at: t + 8000 }); // gave up: no finish

    me = await newSession();
    await seedRun(me.userId, { steps: 3, ms: 70_000, at: t + 9000 });
    await seedRun(me.userId, { steps: 6, ms: 60_000, at: t + 10_000 }); // a slower latest run
  });

  async function board(cookie?: string, query = `from=${FROM}&to=${TO}`): Promise<Response> {
    return SELF.fetch(`${BASE}/api/solo/standing?lang=${LANG}&${query}`, cookie === undefined ? {} : { headers: { Cookie: cookie } });
  }

  it("ranks each player's best run of the race: steps, then time", async () => {
    const body = (await (await board(me.cookie)).json()) as {
      total: number;
      you: unknown;
      top: Array<{ rank: number; name: string; steps: number; elapsedMs: number; attempt: number; you: boolean }>;
    };
    expect(body.top.map((row) => [row.rank, row.name, row.steps, row.elapsedMs, row.attempt, row.you])).toEqual([
      [1, "RB", 3, 50_000, 1, false],
      [2, expect.any(String), 3, 70_000, 1, true],
      [3, "RA", 3, 90_000, 2, false],
      [4, "RC", 5, 40_000, 1, false],
    ]);
    expect(body.total).toBe(4);
    // Everyone who set out on the race, finished or not: RA–RE (RD too fast, RE gave up) and you.
    expect((body as { tried?: number }).tried).toBe(6);
    // The board carries the boat crew size (DOCK_CREW), so the result screen's boat
    // note takes it from the server instead of hard-coding it.
    expect((body as { needed?: number }).needed).toBe(3);
    // Your best isn't your latest finish (a slower replay): the screen says the best counts.
    expect(body.you).toEqual({ rank: 2, steps: 3, elapsedMs: 70_000, attempt: 1, thisRun: false });
  });

  it("names no one as you without a session, and gives no user ids", async () => {
    const res = await board();
    const text = await res.text();
    expect(text).not.toContain(me.userId);
    const body = JSON.parse(text) as { you: unknown; top: Array<{ you: boolean }> };
    expect(body.you).toBeNull();
    expect(body.top.every((row) => !row.you)).toBe(true);
  });

  it("refuses a race that isn't two different page ids", async () => {
    expect((await board(me.cookie, "from=x&to=7202")).status).toBe(400);
    expect((await board(me.cookie, "from=7201")).status).toBe(400);
    expect((await board(me.cookie, "from=7201&to=7201")).status).toBe(400); // a race to its own start
    // Exotic numeric forms Number() would accept are not page ids.
    for (const q of ["from=1e3&to=7202", "from=0x10&to=7202", "from=0o17&to=7202"]) {
      expect((await board(me.cookie, q)).status, q).toBe(400);
    }
  });
});
