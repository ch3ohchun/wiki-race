import { SELF, env } from "cloudflare:test";
import { type FetchLike, type MockPage, WikipediaClient, createMockFetch, wikiTarget } from "@wikirace/wikipedia";
import { describe, expect, it } from "vitest";
import {
  DAILY_CONCEPTS,
  customConceptByKey,
  customConceptTitle,
  dailyConceptTitle,
  dateSeededIndices,
} from "../src/content";
import { customDailyKey, customKeyMatches, ensureCustomDaily, ensureDailyChallenge } from "../src/live";
import { getPoliticsTarget } from "../src/politics";

const BABY = customConceptByKey("嬰兒")!;

/** Fixtures for the Custom Daily start → Politics in `lang`; the start links to the target. */
function customFixtures(lang: string, idBase: number, linked = true): MockPage[] {
  const start = customConceptTitle(BABY, lang)!;
  const target = getPoliticsTarget(lang)!;
  const link = `<a href="./${encodeURIComponent(target.replace(/ /g, "_"))}">${target}</a>`;
  return [
    { id: idBase + 1, revisionId: 1, title: start, html: `<p>${linked ? link : "no links here"}</p>` },
    { id: idBase + 2, revisionId: 1, title: target, html: "<p>The end.</p>" },
  ];
}

/** Fixtures for the date's regular Daily pair in `lang` (used only for coexistence). */
function dailyFixtures(date: string, lang: string, idBase: number): MockPage[] {
  const [i, j] = dateSeededIndices(DAILY_CONCEPTS.length, date);
  const start = dailyConceptTitle(DAILY_CONCEPTS[i]!, lang)!;
  const target = dailyConceptTitle(DAILY_CONCEPTS[j]!, lang)!;
  const link = `<a href="./${encodeURIComponent(target.replace(/ /g, "_"))}">${target}</a>`;
  return [
    { id: idBase + 1, revisionId: 1, title: start, html: `<p>${link}</p>` },
    { id: idBase + 2, revisionId: 1, title: target, html: "<p>The end.</p>" },
  ];
}

/** A client factory over fixtures that records every upstream request URL. */
function recordingClients(pages: MockPage[]) {
  const calls: string[] = [];
  const mock = createMockFetch(pages);
  const fetch: FetchLike = async (url, init) => {
    calls.push(url);
    return mock(url, init);
  };
  return { calls, factory: (lang: string) => new WikipediaClient({ ...wikiTarget(lang), fetch }) };
}

async function storedCustom(date: string): Promise<{ langs: string[]; startKey: string | null }> {
  const { results } = await env.DB.prepare(
    `SELECT cl.wiki_language AS lang, c.start_concept_id AS start_key
       FROM challenges c
       JOIN challenge_localizations cl ON cl.challenge_id = c.id
      WHERE c.challenge_date = ? AND c.kind = 'custom'
      ORDER BY cl.wiki_language`,
  )
    .bind(date)
    .all<{ lang: string; start_key: string }>();
  return { langs: results.map((r) => r.lang), startKey: results[0]?.start_key ?? null };
}

/** Deterministic pick: always the first concept in the pool. */
const pickFirst = () => 0;

describe("Custom Daily (每日客製)", () => {
  it("publishes the day's random start → Politics, then serves it from the database", async () => {
    const date = "2040-01-01";
    const { calls, factory } = recordingClients(customFixtures("zh-tw", 8000));

    const tw = await ensureCustomDaily(env, date, "zh-tw", factory, pickFirst);
    expect(tw).toMatchObject({ wikiLanguage: "zh-tw", startPageId: 8001, targetPageId: 8002 });
    expect(calls.length).toBeGreaterThan(0);
    expect((await storedCustom(date)).startKey).toBe("嬰兒");

    const made = calls.length;
    expect(await ensureCustomDaily(env, date, "zh-tw", factory, pickFirst)).toEqual(tw);
    expect(calls.length).toBe(made); // served from the database, no upstream work
  });

  it("chooses the start once per date and shares it across languages", async () => {
    const date = "2040-02-02";
    const tw = await ensureCustomDaily(
      env,
      date,
      "zh-tw",
      recordingClients(customFixtures("zh-tw", 8100)).factory,
      pickFirst,
    );
    // A different pick index must NOT re-pick: the stored start wins for every later language.
    const ja = await ensureCustomDaily(
      env,
      date,
      "ja",
      recordingClients(customFixtures("ja", 8200)).factory,
      () => 999,
    );
    expect(tw).not.toBeNull();
    expect(ja).not.toBeNull();
    expect(ja!.challengeId).toBe(tw!.challengeId); // one custom challenge per date
    expect((await storedCustom(date)).langs).toEqual(["ja", "zh-tw"]);
  });

  it("coexists with the regular Daily on the same date (one row per kind)", async () => {
    const date = "2040-05-05";
    // zh-tw is always covered by the Daily — every concept has a zh title.
    const daily = await ensureDailyChallenge(
      env,
      date,
      "zh-tw",
      recordingClients(dailyFixtures(date, "zh-tw", 8400)).factory,
    );
    const custom = await ensureCustomDaily(
      env,
      date,
      "zh-tw",
      recordingClients(customFixtures("zh-tw", 8500)).factory,
      pickFirst,
    );
    expect(daily).not.toBeNull();
    expect(custom).not.toBeNull();
    expect(custom!.challengeId).not.toBe(daily!.challengeId);

    const { results } = await env.DB.prepare(
      "SELECT kind FROM challenges WHERE challenge_date = ? ORDER BY kind",
    )
      .bind(date)
      .all<{ kind: string }>();
    expect(results.map((r) => r.kind)).toEqual(["custom", "daily"]);
  });

  it("disables a language whose start article has no links, and does not re-validate", async () => {
    const date = "2040-03-03";
    const { calls, factory } = recordingClients(customFixtures("fr", 8300, false));
    expect(await ensureCustomDaily(env, date, "fr", factory, pickFirst)).toBeNull();
    const made = calls.length;
    expect(made).toBeGreaterThan(0);

    const retry = recordingClients(customFixtures("fr", 8300, false));
    expect(await ensureCustomDaily(env, date, "fr", retry.factory, pickFirst)).toBeNull();
    expect(retry.calls.length).toBe(0); // the disabled language is remembered
  });

  it("does nothing for an unsupported language", async () => {
    const { calls, factory } = recordingClients([]);
    expect(await ensureCustomDaily(env, "2040-04-04", "xx", factory, pickFirst)).toBeNull();
    expect(calls).toEqual([]);
  });

  it("keeps a retired concept's day alive in Chinese (key as the zh title); others sit out", async () => {
    const date = "2040-07-07";
    // A day was published with a concept that has since been removed from the pool.
    await env.DB.prepare(
      "INSERT INTO challenges (id, challenge_date, start_concept_id, target_concept_id, kind, status, published_at) VALUES (?,?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), date, "退役詞", "Politics", "custom", "published", 0)
      .run();

    // Chinese still resolves — the stored key is the zh article title.
    const target = getPoliticsTarget("zh-tw")!; // 政治
    const link = `<a href="./${encodeURIComponent(target)}">${target}</a>`;
    const pages: MockPage[] = [
      { id: 9001, revisionId: 1, title: "退役詞", html: `<p>${link}</p>` },
      { id: 9002, revisionId: 1, title: target, html: "<p>The end.</p>" },
    ];
    const tw = await ensureCustomDaily(env, date, "zh-tw", recordingClients(pages).factory, pickFirst);
    expect(tw).toMatchObject({ wikiLanguage: "zh-tw", startPageId: 9001, targetPageId: 9002 });

    // English has no title for a pool-less concept, so it sits the day out.
    expect(await ensureCustomDaily(env, date, "en", recordingClients([]).factory, pickFirst)).toBeNull();
  });
});

describe("Custom Daily secret-link gate", () => {
  it("accepts only the exact key (length- and content-checked, null-safe)", () => {
    const key = customDailyKey(env);
    expect(customKeyMatches(env, key)).toBe(true);
    expect(customKeyMatches(env, null)).toBe(false);
    expect(customKeyMatches(env, "")).toBe(false);
    expect(customKeyMatches(env, `${key}x`)).toBe(false); // wrong length
    expect(customKeyMatches(env, key.slice(0, -1))).toBe(false); // too short
    expect(customKeyMatches(env, `${key.slice(0, -1)}0`)).toBe(false); // same length, wrong char
  });

  it("404s a start with no key or a wrong key — the mode stays unlisted", async () => {
    const noKey = await SELF.fetch("https://wikirace.test/api/custom/start?lang=zh-tw", { method: "POST" });
    expect(noKey.status).toBe(404);

    const wrongKey = await SELF.fetch("https://wikirace.test/api/custom/start?lang=zh-tw&key=nope", {
      method: "POST",
    });
    expect(wrongKey.status).toBe(404);
  });

  it("lets the right key past the gate (then stops at auth, not 404)", async () => {
    const key = customDailyKey(env);
    const res = await SELF.fetch(`https://wikirace.test/api/custom/start?lang=zh-tw&key=${key}`, {
      method: "POST",
    });
    // Past the gate: no session cookie here, so it fails at auth — proving the key opened it.
    expect(res.status).not.toBe(404);
    expect(res.status).toBe(401);
  });
});
