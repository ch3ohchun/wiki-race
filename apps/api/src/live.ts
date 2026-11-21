import { WikipediaClient, normalizeTitle, wikiTarget } from "@wikirace/wikipedia";
import { retryingFetch } from "./article-proxy";
import { type ChallengeDefinition, type ClientFactory, publishDailyChallenge } from "./challenges";
import { DAILY_CONCEPTS, dailyConceptTitle, dateSeededIndices } from "./content";
import { GENERATED_LANGUAGES } from "./content-langs";
import { type DailyChallenge, getDailyChallenge } from "./daily";
import type { Env } from "./env";

/** Wikipedia languages the Daily challenge is published for (parallel pools). */
export const SUPPORTED_DAILY_LANGUAGES: readonly string[] = ["en", "zh-tw", "zh-cn", ...GENERATED_LANGUAGES];
export const LIVE_RULESET_VERSION = "v1";

/**
 * A Wikipedia client for an app wiki-language code (en / zh-tw / zh-cn), with the
 * descriptive User-Agent (T4.8) and, for Chinese, the display variant.
 */
export function makeLiveClient(code: string): WikipediaClient {
  return new WikipediaClient({
    ...wikiTarget(code),
    fetch: retryingFetch((u, init) => fetch(u, init)),
  });
}

/** Resolve a single article title to its page id (null if missing). */
export async function resolveTitle(client: WikipediaClient, title: string): Promise<number | null> {
  const map = await client.resolveTitles([title]);
  return map.get(normalizeTitle(title)) ?? null;
}

/** Resolve a (start, target) title pair to page ids; null if either is missing. */
export async function resolvePair(
  client: WikipediaClient,
  startTitle: string,
  targetTitle: string,
): Promise<{ startPageId: number; targetPageId: number } | null> {
  const map = await client.resolveTitles([startTitle, targetTitle]);
  const startPageId = map.get(normalizeTitle(startTitle));
  const targetPageId = map.get(normalizeTitle(targetTitle));
  if (startPageId === undefined || targetPageId === undefined) return null;
  return { startPageId, targetPageId };
}

/**
 * Ensure today's daily challenge exists (publish on first access from the
 * date-seeded content pool — same concept slots across languages), then return
 * the localization for `language`. Publishing is idempotent per date and a
 * language whose articles fail validation is disabled (→ returns null).
 *
 * Only the requested language is resolved and published; the others join the
 * same date's challenge as their own players arrive. So one request talks to
 * one Wikipedia edition, not all thirteen.
 */
export async function ensureDailyChallenge(
  env: Env,
  date: string,
  language: string,
  makeClient: ClientFactory = makeLiveClient,
): Promise<DailyChallenge | null> {
  const lang = language.toLowerCase();
  const existing = await getDailyChallenge(env, date, lang);
  if (existing !== null) return existing;
  if (!SUPPORTED_DAILY_LANGUAGES.includes(lang)) return null;

  // Every language plays the SAME two concepts on a date, drawn from the aligned
  // concept list — not the big per-language random pools.
  const [i, j] = dateSeededIndices(DAILY_CONCEPTS.length, date);
  const startConcept = DAILY_CONCEPTS[i]!;
  const targetConcept = DAILY_CONCEPTS[j]!;
  const startTitle = dailyConceptTitle(startConcept, lang);
  const targetTitle = dailyConceptTitle(targetConcept, lang);
  if (startTitle === null || targetTitle === null) return null; // no equivalent article today

  // Already published for this language but disabled: don't re-validate per request.
  if (await hasLocalization(env, date, lang)) return null;

  const pair = await resolvePair(makeClient(lang), startTitle, targetTitle);
  if (pair === null) return null;

  const definition: ChallengeDefinition = {
    challengeDate: date,
    startConceptId: startConcept.en,
    targetConceptId: targetConcept.en,
    localizations: [{ wikiLanguage: lang, ...pair, rulesetVersion: LIVE_RULESET_VERSION }],
  };
  try {
    await publishDailyChallenge(env, definition, makeClient);
  } catch {
    // A concurrent first request for this date (or language) won the insert.
    // Publishing again only adds whatever is still missing.
    await publishDailyChallenge(env, definition, makeClient).catch(() => undefined);
  }
  return getDailyChallenge(env, date, lang);
}

/** Whether `language` has a stored localization (active or disabled) for the date. */
async function hasLocalization(env: Env, date: string, language: string): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT 1 AS found
       FROM challenges c
       JOIN challenge_localizations cl ON cl.challenge_id = c.id
      WHERE c.challenge_date = ? AND cl.wiki_language = ?`,
  )
    .bind(date, language)
    .first<{ found: number }>();
  return row !== null;
}
