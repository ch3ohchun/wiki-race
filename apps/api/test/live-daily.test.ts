import { env } from "cloudflare:test";
import { type FetchLike, type MockPage, WikipediaClient, createMockFetch, wikiTarget } from "@wikirace/wikipedia";
import { describe, expect, it } from "vitest";
import { DAILY_CONCEPTS, dailyConceptTitle, dateSeededIndices } from "../src/content";
import { SUPPORTED_DAILY_LANGUAGES, ensureDailyChallenge } from "../src/live";

/**
 * The first date in `year` whose two Daily concepts exist in every given language.
 * Tests share one database, so each uses its own year.
 */
function dateCoveredBy(languages: string[], year: number): string {
  for (let day = 1; day <= 365; day += 1) {
    const date = new Date(Date.UTC(year, 0, day)).toISOString().slice(0, 10);
    const [i, j] = dateSeededIndices(DAILY_CONCEPTS.length, date);
    const covered = languages.every(
      (lang) => dailyConceptTitle(DAILY_CONCEPTS[i]!, lang) !== null && dailyConceptTitle(DAILY_CONCEPTS[j]!, lang) !== null,
    );
    if (covered) return date;
  }
  throw new Error("no covered date");
}

/** Fixture articles for a date's two Daily concepts in `lang`: the start links to the target. */
function dailyFixtures(date: string, lang: string, idBase: number, linked = true): MockPage[] {
  const [i, j] = dateSeededIndices(DAILY_CONCEPTS.length, date);
  const start = dailyConceptTitle(DAILY_CONCEPTS[i]!, lang)!;
  const target = dailyConceptTitle(DAILY_CONCEPTS[j]!, lang)!;
  const link = `<a href="./${encodeURIComponent(target.replace(/ /g, "_"))}">${target}</a>`;
  return [
    { id: idBase + 1, revisionId: 1, title: start, html: `<p>${linked ? link : "no links here"}</p>` },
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

async function storedLanguages(date: string): Promise<string[]> {
  const { results } = await env.DB.prepare(
    `SELECT cl.wiki_language AS lang FROM challenges c
       JOIN challenge_localizations cl ON cl.challenge_id = c.id
      WHERE c.challenge_date = ? ORDER BY cl.wiki_language`,
  )
    .bind(date)
    .all<{ lang: string }>();
  return results.map((r) => r.lang);
}

describe("Daily challenge across languages", () => {
  it("is published for all thirteen Wikipedia languages", () => {
    expect([...SUPPORTED_DAILY_LANGUAGES].sort()).toEqual(
      ["de", "en", "es", "fr", "id", "it", "ja", "ko", "pt", "ru", "vi", "zh-cn", "zh-tw"].sort(),
    );
  });

  it("publishes only the language asked for, then serves it from the database", async () => {
    const date = dateCoveredBy(["ja"], 2031);
    const { calls, factory } = recordingClients(dailyFixtures(date, "ja", 7000));

    const ja = await ensureDailyChallenge(env, date, "ja", factory);
    expect(ja).toMatchObject({ wikiLanguage: "ja", startPageId: 7001, targetPageId: 7002 });
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((url) => url.includes("//ja.wikipedia.org/"))).toBe(true);
    expect(await storedLanguages(date)).toEqual(["ja"]);

    const made = calls.length;
    expect(await ensureDailyChallenge(env, date, "ja", factory)).toEqual(ja);
    expect(calls.length).toBe(made); // no upstream work the second time
  });

  it("adds another language to the same day's challenge when its players arrive", async () => {
    const date = dateCoveredBy(["ko", "de"], 2032);
    const ko = await ensureDailyChallenge(env, date, "ko", recordingClients(dailyFixtures(date, "ko", 7100)).factory);
    const de = await ensureDailyChallenge(env, date, "de", recordingClients(dailyFixtures(date, "de", 7200)).factory);
    expect(ko).not.toBeNull();
    expect(de).not.toBeNull();
    expect(de!.challengeId).toBe(ko!.challengeId); // one global challenge per date
    expect(await storedLanguages(date)).toEqual(["de", "ko"]);
  });

  it("does not re-validate a language that was disabled for the day", async () => {
    const date = dateCoveredBy(["fr"], 2033);
    // The start article has no links, so validation disables French for the day.
    const { calls, factory } = recordingClients(dailyFixtures(date, "fr", 7300, false));

    expect(await ensureDailyChallenge(env, date, "fr", factory)).toBeNull();
    const made = calls.length;
    expect(made).toBeGreaterThan(0);
    expect(await ensureDailyChallenge(env, date, "fr", factory)).toBeNull();
    expect(calls.length).toBe(made);
  });

  it("does nothing for an unsupported language", async () => {
    const { calls, factory } = recordingClients([]);
    expect(await ensureDailyChallenge(env, "2034-06-01", "xx", factory)).toBeNull();
    expect(calls).toEqual([]);
  });
});
