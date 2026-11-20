import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { getDailyLeaderboard, getDailyPath, submitDailyResult } from "../src/daily";

const DATE = "2027-02-01";
let challengeId: string;

async function seedUser(id: string): Promise<void> {
  await env.DB.prepare("INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?,?,?)")
    .bind(id, id, 0)
    .run();
}
async function seedMatch(id: string): Promise<void> {
  await env.DB.prepare(
    "INSERT OR IGNORE INTO matches (id, mode, wiki_language, start_page_id, target_page_id, ruleset_version, status) VALUES (?,?,?,?,?,?,?)",
  )
    .bind(id, "daily", "en", 1, 2, "v1", "finished")
    .run();
}
async function seedNav(matchId: string, userId: string, seq: number, from: number, to: number): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO navigation_events (id, match_id, user_id, action_id, sequence_number, from_page_id, to_page_id, page_revision_id, server_timestamp) VALUES (?,?,?,?,?,?,?,?,?)",
  )
    .bind(crypto.randomUUID(), matchId, userId, `act-${seq}`, seq, from, to, 0, 0)
    .run();
}

describe("daily leaderboard", () => {
  beforeAll(async () => {
    challengeId = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO challenges (id, challenge_date, start_concept_id, target_concept_id, status, published_at) VALUES (?,?,?,?,?,?)",
    )
      .bind(challengeId, DATE, "s", "t", "published", 0)
      .run();

    for (const id of ["lb-a", "lb-b", "lb-c", "lb-d"]) {
      await seedUser(id);
      await seedMatch(`m-${id}`);
    }

    // en entries
    await submitDailyResult(env, mk("lb-a", 3, 1000), 100);
    await submitDailyResult(env, mk("lb-b", 2, 5000), 200);
    await submitDailyResult(env, mk("lb-c", 3, 1000), 50);
    // ja entry (language isolation)
    await submitDailyResult(
      env,
      { challengeId, wikiLanguage: "ja", userId: "lb-d", matchId: "m-lb-d", steps: 1, elapsedMs: 400, finished: true },
      100,
    );

    // B's path (revealed only after the challenge ends)
    await seedNav("m-lb-b", "lb-b", 1, 100, 200);
    await seedNav("m-lb-b", "lb-b", 2, 200, 300);
  });

  function mk(userId: string, steps: number, elapsedMs: number) {
    return {
      challengeId,
      wikiLanguage: "en",
      userId,
      matchId: `m-${userId}`,
      steps,
      elapsedMs,
      finished: true,
    };
  }

  it("sorts by steps, then time, then server submit time", async () => {
    const board = await getDailyLeaderboard(env, challengeId, "en");
    expect(board.map((e) => e.userId)).toEqual(["lb-b", "lb-c", "lb-a"]);
    expect(board.map((e) => e.rank)).toEqual([1, 2, 3]);
  });

  it("isolates leaderboards per language", async () => {
    const en = await getDailyLeaderboard(env, challengeId, "en");
    const ja = await getDailyLeaderboard(env, challengeId, "ja");
    expect(en.map((e) => e.userId)).not.toContain("lb-d");
    expect(ja.map((e) => e.userId)).toEqual(["lb-d"]);
  });

  it("hides a player's path until the challenge ends", async () => {
    const during = Date.parse("2027-02-01T12:00:00Z");
    expect(await getDailyPath(env, challengeId, "en", "lb-b", during)).toBeNull();
  });

  it("reveals the path after the challenge ends", async () => {
    const after = Date.parse("2027-02-02T00:00:00Z");
    const path = await getDailyPath(env, challengeId, "en", "lb-b", after);
    expect(path).toEqual([
      { fromPageId: 100, toPageId: 200 },
      { fromPageId: 200, toPageId: 300 },
    ]);
  });
});
