import { env } from "cloudflare:test";
import { type MockPage, WikipediaClient, createMockFetch } from "@wikirace/wikipedia";
import { beforeAll, describe, expect, it } from "vitest";
import { publishDailyChallenge } from "../src/challenges";
import { getDailyChallenge, submitDailyResult } from "../src/daily";

const EN_FIXTURES: MockPage[] = [
  { id: 100, revisionId: 1, title: "Philosophy", html: '<a href="./Science">Science</a>' },
  { id: 200, revisionId: 2, title: "Science", html: '<a href="./Philosophy">Philosophy</a>' },
];
const ZH_FIXTURES: MockPage[] = [{ id: 500, revisionId: 1, title: "哲學", html: '<a href="./科學">科學</a>' }];

function makeClient(language: string): WikipediaClient {
  return new WikipediaClient({
    language,
    fetch: createMockFetch(language === "zh" ? ZH_FIXTURES : EN_FIXTURES),
  });
}

async function seedUser(id: string): Promise<void> {
  await env.DB.prepare("INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?,?,?)")
    .bind(id, id, 0)
    .run();
}

async function seedMatch(id: string): Promise<void> {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO matches (id, mode, wiki_language, start_page_id, target_page_id, ruleset_version, status) VALUES (?,?,?,?,?,?,?)",
  )
    .bind(id, "daily", "en", 100, 200, "v1", "finished")
    .run();
}

const DATE = "2027-01-01";
let challengeId: string;

describe("daily challenge flow", () => {
  beforeAll(async () => {
    const result = await publishDailyChallenge(
      env,
      {
        challengeDate: DATE,
        startConceptId: "s",
        targetConceptId: "t",
        localizations: [
          { wikiLanguage: "en", startPageId: 100, targetPageId: 200, rulesetVersion: "v1" },
          { wikiLanguage: "zh", startPageId: 500, targetPageId: 600, rulesetVersion: "v1" }, // target missing → disabled
        ],
      },
      makeClient,
    );
    challengeId = result.challengeId;
    await seedUser("u1");
    await seedUser("u2");
    await seedMatch("m1");
    await seedMatch("m2");
    await seedMatch("m3");
  });

  it("returns the active localization for a language", async () => {
    const challenge = await getDailyChallenge(env, DATE, "en");
    expect(challenge?.challengeId).toBe(challengeId);
    expect(challenge?.startPageId).toBe(100);
    expect(challenge?.targetPageId).toBe(200);
  });

  it("returns null for a disabled language", async () => {
    expect(await getDailyChallenge(env, DATE, "zh")).toBeNull();
  });

  it("ranks the first finished submission", async () => {
    const res = await submitDailyResult(env, {
      challengeId,
      wikiLanguage: "en",
      userId: "u1",
      matchId: "m1",
      steps: 3,
      elapsedMs: 1000,
      finished: true,
    });
    expect(res).toEqual({ ranked: true, reason: "ranked" });
  });

  it("treats a replay as practice (does not overwrite)", async () => {
    const res = await submitDailyResult(env, {
      challengeId,
      wikiLanguage: "en",
      userId: "u1",
      matchId: "m2", // different match, same player+challenge+language
      steps: 1,
      elapsedMs: 50,
      finished: true,
    });
    expect(res).toEqual({ ranked: false, reason: "already_submitted" });

    const { results } = await env.DB.prepare(
      "SELECT steps, match_id FROM daily_results WHERE challenge_id = ? AND wiki_language = 'en' AND user_id = 'u1'",
    )
      .bind(challengeId)
      .all<{ steps: number; match_id: string }>();
    expect(results.length).toBe(1);
    expect(results[0]?.steps).toBe(3); // original, not overwritten
    expect(results[0]?.match_id).toBe("m1");
  });

  it("does not rank an unfinished submission", async () => {
    const res = await submitDailyResult(env, {
      challengeId,
      wikiLanguage: "en",
      userId: "u2",
      matchId: "m3",
      steps: 1,
      elapsedMs: 10,
      finished: false,
    });
    expect(res).toEqual({ ranked: false, reason: "not_finished" });

    const row = await env.DB.prepare(
      "SELECT id FROM daily_results WHERE challenge_id = ? AND user_id = 'u2'",
    )
      .bind(challengeId)
      .first();
    expect(row).toBeNull();
  });
});
