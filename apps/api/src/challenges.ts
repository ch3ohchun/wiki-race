import type { WikipediaClient } from "@wikirace/wikipedia";
import type { Env } from "./env";

export interface ChallengeLocalizationInput {
  wikiLanguage: string;
  startPageId: number;
  targetPageId: number;
  rulesetVersion: string;
}

export interface ChallengeDefinition {
  /** UTC date, YYYY-MM-DD. The global challenge id for the day (PRD §3.1). */
  challengeDate: string;
  startConceptId: string;
  targetConceptId: string;
  localizations: ChallengeLocalizationInput[];
}

export type LocalizationStatus = "active" | "disabled";

export interface PublishResult {
  challengeId: string;
  created: boolean;
  localizations: Array<{ wikiLanguage: string; status: LocalizationStatus }>;
}

export type ClientFactory = (language: string) => WikipediaClient;

/**
 * A localization is playable only if its start article exists AND has at least
 * one legal link, and its target article exists. A missing/dead language is
 * disabled — never substituted with a non-equivalent article (PRD §3.1).
 */
export async function validateLocalization(
  loc: ChallengeLocalizationInput,
  client: WikipediaClient,
): Promise<LocalizationStatus> {
  const start = await client.getArticleById(loc.startPageId);
  if (start.kind !== "article" || start.article.links.length === 0) {
    return "disabled";
  }
  const target = await client.getArticleById(loc.targetPageId);
  if (target.kind !== "article") {
    return "disabled";
  }
  return "active";
}

/**
 * Publish the daily challenge for a UTC date. Validates every language before
 * publishing; missing languages are disabled. Idempotent per date.
 */
export async function publishDailyChallenge(
  env: Env,
  definition: ChallengeDefinition,
  makeClient: ClientFactory,
  now = Date.now(),
): Promise<PublishResult> {
  // The regular Daily is kind 'daily'; a Custom Daily may share the date (see
  // live.ts), so scope the existence check — otherwise a custom row would be
  // mistaken for the daily and get daily localizations grafted onto it.
  const existing = await env.DB.prepare(
    "SELECT id FROM challenges WHERE challenge_date = ? AND kind = 'daily'",
  )
    .bind(definition.challengeDate)
    .first<{ id: string }>();
  if (existing !== null) {
    const { results } = await env.DB.prepare(
      "SELECT wiki_language, status FROM challenge_localizations WHERE challenge_id = ?",
    )
      .bind(existing.id)
      .all<{ wiki_language: string; status: string }>();
    const stored = results.map((r) => ({
      wikiLanguage: r.wiki_language,
      status: (r.status === "active" ? "active" : "disabled") as LocalizationStatus,
    }));

    // Backfill any requested localization that isn't stored yet, so a language
    // added after the challenge was first published (e.g. zh-tw/zh-cn replacing
    // an older zh) still becomes playable today instead of 404-ing until the
    // next day's cron. Validated exactly like a fresh localization.
    const present = new Set(stored.map((s) => s.wikiLanguage));
    const missing = definition.localizations.filter((l) => !present.has(l.wikiLanguage));
    const added: Array<{ wikiLanguage: string; status: LocalizationStatus }> = [];
    for (const loc of missing) {
      const status = await validateLocalization(loc, makeClient(loc.wikiLanguage));
      await env.DB.prepare(
        "INSERT INTO challenge_localizations (id, challenge_id, wiki_language, start_page_id, target_page_id, ruleset_version, status) VALUES (?,?,?,?,?,?,?)",
      )
        .bind(
          crypto.randomUUID(),
          existing.id,
          loc.wikiLanguage,
          loc.startPageId,
          loc.targetPageId,
          loc.rulesetVersion,
          status,
        )
        .run();
      added.push({ wikiLanguage: loc.wikiLanguage, status });
    }

    return {
      challengeId: existing.id,
      created: false,
      localizations: [...stored, ...added],
    };
  }

  const validated = [];
  for (const loc of definition.localizations) {
    const status = await validateLocalization(loc, makeClient(loc.wikiLanguage));
    validated.push({ ...loc, status });
  }

  const challengeId = crypto.randomUUID();
  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      "INSERT INTO challenges (id, challenge_date, start_concept_id, target_concept_id, kind, status, published_at) VALUES (?,?,?,?,?,?,?)",
    ).bind(
      challengeId,
      definition.challengeDate,
      definition.startConceptId,
      definition.targetConceptId,
      "daily",
      "published",
      now,
    ),
    ...validated.map((v) =>
      env.DB.prepare(
        "INSERT INTO challenge_localizations (id, challenge_id, wiki_language, start_page_id, target_page_id, ruleset_version, status) VALUES (?,?,?,?,?,?,?)",
      ).bind(
        crypto.randomUUID(),
        challengeId,
        v.wikiLanguage,
        v.startPageId,
        v.targetPageId,
        v.rulesetVersion,
        v.status,
      ),
    ),
  ];
  await env.DB.batch(statements);

  return {
    challengeId,
    created: true,
    localizations: validated.map((v) => ({ wikiLanguage: v.wikiLanguage, status: v.status })),
  };
}
