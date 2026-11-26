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
    await seedMatch("m4");
    await seedMatch("m5");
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

  /** u1's stored row for the challenge in English. */
  async function stored() {
    return env.DB.prepare(
      "SELECT steps, elapsed_ms, match_id, rank_eligible, attempts, best_attempt FROM daily_results WHERE challenge_id = ? AND wiki_language = 'en' AND user_id = 'u1'",
    )
      .bind(challengeId)
      .first<{ steps: number; elapsed_ms: number; match_id: string; rank_eligible: number; attempts: number; best_attempt: number }>();
  }

  const replay = (matchId: string, steps: number, elapsedMs: number) =>
    submitDailyResult(env, { challengeId, wikiLanguage: "en", userId: "u1", matchId, steps, elapsedMs, finished: true });

  it("keeps the player's best run: a better replay replaces it, and says which try it was", async () => {
    expect(await replay("m2", 2, 60_000)).toEqual({ ranked: true, reason: "improved" });
    expect(await stored()).toEqual({
      steps: 2,
      elapsed_ms: 60_000,
      match_id: "m2",
      rank_eligible: 1,
      attempts: 2,
      best_attempt: 2,
    });
  });

  it("counts a slower replay as a try but keeps the better run", async () => {
    expect(await replay("m3", 2, 90_000)).toEqual({ ranked: false, reason: "kept" });
    expect(await stored()).toMatchObject({ steps: 2, elapsed_ms: 60_000, match_id: "m2", attempts: 3, best_attempt: 2 });
  });

  it("never lets a flagged run replace a real one", async () => {
    expect(await replay("m4", 1, 50)).toEqual({ ranked: false, reason: "anomalous" });
    expect(await stored()).toMatchObject({ steps: 2, match_id: "m2", rank_eligible: 1, attempts: 4, best_attempt: 2 });
  });

  it("records the same run only once", async () => {
    expect(await replay("m2", 2, 60_000)).toEqual({ ranked: true, reason: "duplicate" });
    expect(await stored()).toMatchObject({ attempts: 4, best_attempt: 2 });
  });

  it("does not inflate attempts when a non-best run is re-settled (retry/alarm)", async () => {
    // A genuinely new finish counts as a try (attempts 4 → 5)...
    expect(await replay("m5", 2, 95_000)).toEqual({ ranked: false, reason: "kept" });
    expect(await stored()).toMatchObject({ match_id: "m2", attempts: 5, best_attempt: 2 });
    // ...but re-settling that very run (settlement re-runs before the room is
    // marked finished) must be a no-op — not another attempt, not a reshuffled try.
    expect(await replay("m5", 2, 95_000)).toEqual({ ranked: true, reason: "duplicate" });
    expect(await stored()).toMatchObject({ match_id: "m2", attempts: 5, best_attempt: 2 });
  });

  it("lets a later real run replace a flagged first finish, and then it ranks", async () => {
    await seedUser("flip");
    await seedMatch("mf1");
    await seedMatch("mf2");
    const submit = (matchId: string, steps: number, elapsedMs: number) =>
      submitDailyResult(env, { challengeId, wikiLanguage: "en", userId: "flip", matchId, steps, elapsedMs, finished: true });
    // The first finish is too fast to be real: stored, but not rank-eligible.
    expect(await submit("mf1", 1, 50)).toEqual({ ranked: false, reason: "anomalous" });
    // A later human-paced run beats it (rank_eligible 0 → 1) and becomes the ranked one.
    expect(await submit("mf2", 3, 30_000)).toEqual({ ranked: true, reason: "improved" });
    const row = await env.DB.prepare(
      "SELECT steps, rank_eligible, match_id, attempts, best_attempt FROM daily_results WHERE challenge_id = ? AND user_id = 'flip'",
    )
      .bind(challengeId)
      .first();
    expect(row).toMatchObject({ steps: 3, rank_eligible: 1, match_id: "mf2", attempts: 2, best_attempt: 2 });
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
