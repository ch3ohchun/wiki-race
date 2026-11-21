import {
  createExecutionContext,
  createScheduledController,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import { type MockPage, WikipediaClient, createMockFetch } from "@wikirace/wikipedia";
import { describe, expect, it } from "vitest";
import { type ChallengeDefinition, publishDailyChallenge } from "../src/challenges";
import worker from "../src/index";

const EN_FIXTURES: MockPage[] = [
  { id: 100, revisionId: 1, title: "Philosophy", html: '<a href="./Science">Science</a>' },
  { id: 200, revisionId: 2, title: "Science", html: '<a href="./Philosophy">Philosophy</a>' },
];
const ZH_FIXTURES: MockPage[] = [
  { id: 500, revisionId: 1, title: "哲學", html: '<a href="./科學">科學</a>' },
  // target id 600 intentionally absent → that language must be disabled
];

function makeClient(language: string): WikipediaClient {
  const fixtures = language === "zh" ? ZH_FIXTURES : EN_FIXTURES;
  return new WikipediaClient({ language, fetch: createMockFetch(fixtures) });
}

function def(date: string, localizations: ChallengeDefinition["localizations"]): ChallengeDefinition {
  return { challengeDate: date, startConceptId: "start", targetConceptId: "target", localizations };
}

describe("daily challenge publishing", () => {
  it("publishes and marks a valid localization active", async () => {
    const result = await publishDailyChallenge(
      env,
      def("2026-12-01", [{ wikiLanguage: "en", startPageId: 100, targetPageId: 200, rulesetVersion: "v1" }]),
      makeClient,
    );
    expect(result.created).toBe(true);
    expect(result.localizations).toEqual([{ wikiLanguage: "en", status: "active" }]);

    const ch = await env.DB.prepare("SELECT status FROM challenges WHERE challenge_date = ?")
      .bind("2026-12-01")
      .first<{ status: string }>();
    expect(ch?.status).toBe("published");
  });

  it("disables a language whose article is missing (no substitution)", async () => {
    const result = await publishDailyChallenge(
      env,
      def("2026-12-02", [
        { wikiLanguage: "en", startPageId: 100, targetPageId: 200, rulesetVersion: "v1" },
        { wikiLanguage: "zh", startPageId: 500, targetPageId: 600, rulesetVersion: "v1" },
      ]),
      makeClient,
    );
    const byLang = Object.fromEntries(result.localizations.map((l) => [l.wikiLanguage, l.status]));
    expect(byLang.en).toBe("active");
    expect(byLang.zh).toBe("disabled");

    const zh = await env.DB.prepare(
      "SELECT status FROM challenge_localizations WHERE wiki_language = 'zh' AND start_page_id = 500",
    ).first<{ status: string }>();
    expect(zh?.status).toBe("disabled");
  });

  it("is idempotent on re-publish for the same date", async () => {
    const d = def("2026-12-03", [
      { wikiLanguage: "en", startPageId: 100, targetPageId: 200, rulesetVersion: "v1" },
    ]);
    const first = await publishDailyChallenge(env, d, makeClient);
    const second = await publishDailyChallenge(env, d, makeClient);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.challengeId).toBe(first.challengeId);

    const count = await env.DB.prepare(
      "SELECT COUNT(*) AS c FROM challenges WHERE challenge_date = ?",
    )
      .bind("2026-12-03")
      .first<{ c: number }>();
    expect(count?.c).toBe(1);
  });

  it("backfills a localization added after the challenge was first published", async () => {
    const date = "2026-12-04";
    const first = await publishDailyChallenge(
      env,
      def(date, [{ wikiLanguage: "en", startPageId: 100, targetPageId: 200, rulesetVersion: "v1" }]),
      makeClient,
    );
    expect(first.created).toBe(true);

    // Re-publish for the same date with an extra language → it is ADDED (the old
    // behaviour returned early and the new language 404'd until the next day).
    const second = await publishDailyChallenge(
      env,
      def(date, [
        { wikiLanguage: "en", startPageId: 100, targetPageId: 200, rulesetVersion: "v1" },
        { wikiLanguage: "fr", startPageId: 100, targetPageId: 200, rulesetVersion: "v1" },
      ]),
      makeClient,
    );
    expect(second.created).toBe(false);
    expect(second.challengeId).toBe(first.challengeId);
    expect(Object.fromEntries(second.localizations.map((l) => [l.wikiLanguage, l.status])).fr).toBe(
      "active",
    );

    const fr = await env.DB.prepare(
      "SELECT cl.status FROM challenge_localizations cl JOIN challenges c ON c.id = cl.challenge_id WHERE c.challenge_date = ? AND cl.wiki_language = 'fr'",
    )
      .bind(date)
      .first<{ status: string }>();
    expect(fr?.status).toBe("active");

    // The already-present en localization is not duplicated.
    const enCount = await env.DB.prepare(
      "SELECT COUNT(*) AS c FROM challenge_localizations cl JOIN challenges c ON c.id = cl.challenge_id WHERE c.challenge_date = ? AND cl.wiki_language = 'en'",
    )
      .bind(date)
      .first<{ c: number }>();
    expect(enCount?.c).toBe(1);
  });

  it("scheduled cron handler runs as a no-op when no challenge is authored", async () => {
    const controller = createScheduledController({
      scheduledTime: Date.parse("2030-01-01T00:00:00Z"),
      cron: "0 0 * * *",
    });
    const ctx = createExecutionContext();
    await worker.scheduled?.(controller, env, ctx);
    await waitOnExecutionContext(ctx);

    const ch = await env.DB.prepare("SELECT id FROM challenges WHERE challenge_date = ?")
      .bind("2030-01-01")
      .first();
    expect(ch).toBeNull();
  });
});
