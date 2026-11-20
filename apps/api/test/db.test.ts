import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const db = env.DB;

async function seedUser(id: string): Promise<void> {
  await db.prepare("INSERT INTO users (id, display_name, created_at) VALUES (?,?,?)").bind(id, "P", 0).run();
}
async function seedMatch(id: string): Promise<void> {
  await db
    .prepare(
      "INSERT INTO matches (id, mode, wiki_language, start_page_id, target_page_id, ruleset_version, status) VALUES (?,?,?,?,?,?,?)",
    )
    .bind(id, "solo", "en", 1, 2, "v1", "pending")
    .run();
}
async function seedChallenge(id: string, date: string): Promise<void> {
  await db
    .prepare(
      "INSERT INTO challenges (id, challenge_date, start_concept_id, target_concept_id, status) VALUES (?,?,?,?,?)",
    )
    .bind(id, date, "A", "B", "published")
    .run();
}

describe("D1 schema migration", () => {
  it("creates all 11 PRD §7 tables", async () => {
    const { results } = await db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations'",
      )
      .all<{ name: string }>();
    const names = results.map((r) => r.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "users",
        "sessions",
        "challenges",
        "challenge_localizations",
        "rooms",
        "matches",
        "match_players",
        "navigation_events",
        "daily_results",
        "ghost_records",
        "share_cards",
      ]),
    );
  });
});

describe("unique constraints", () => {
  it("rejects duplicate (challenge_id, wiki_language) in challenge_localizations", async () => {
    await seedChallenge("c1", "2026-11-21");
    const insert = (id: string) =>
      db
        .prepare(
          "INSERT INTO challenge_localizations (id, challenge_id, wiki_language, start_page_id, target_page_id, ruleset_version) VALUES (?,?,?,?,?,?)",
        )
        .bind(id, "c1", "en", 1, 2, "v1")
        .run();
    await insert("l1");
    await expect(insert("l2")).rejects.toThrow();
  });

  it("rejects duplicate (match_id, user_id, action_id) in navigation_events", async () => {
    await seedUser("u3");
    await seedMatch("m3");
    const insert = (id: string, seq: number) =>
      db
        .prepare(
          "INSERT INTO navigation_events (id, match_id, user_id, action_id, sequence_number, from_page_id, to_page_id, page_revision_id, server_timestamp) VALUES (?,?,?,?,?,?,?,?,?)",
        )
        .bind(id, "m3", "u3", "act1", seq, 1, 2, 100, 0)
        .run();
    await insert("n1", 1);
    await expect(insert("n2", 2)).rejects.toThrow();
  });

  it("rejects duplicate (match_id, user_id) primary key in match_players", async () => {
    await seedUser("u4");
    await seedMatch("m4");
    const insert = () =>
      db
        .prepare("INSERT INTO match_players (match_id, user_id, is_ranked) VALUES (?,?,0)")
        .bind("m4", "u4")
        .run();
    await insert();
    await expect(insert()).rejects.toThrow();
  });

  it("rejects duplicate (challenge_id, wiki_language, user_id) in daily_results", async () => {
    await seedChallenge("c2", "2026-11-22");
    await seedUser("u5");
    await seedMatch("m5");
    const insert = (id: string, steps: number) =>
      db
        .prepare(
          "INSERT INTO daily_results (id, challenge_id, wiki_language, user_id, match_id, steps, elapsed_ms, submitted_at) VALUES (?,?,?,?,?,?,?,?)",
        )
        .bind(id, "c2", "en", "u5", "m5", steps, 1000, 0)
        .run();
    await insert("d1", 3);
    await expect(insert("d2", 4)).rejects.toThrow();
  });

  it("rejects duplicate session token_hash", async () => {
    await seedUser("u6");
    const insert = (id: string) =>
      db
        .prepare("INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?,?,?,?,?)")
        .bind(id, "u6", "same-hash", 0, 0)
        .run();
    await insert("s1");
    await expect(insert("s2")).rejects.toThrow();
  });
});
