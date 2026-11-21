import { WikipediaClient, normalizeTitle, wikiTarget } from "@wikirace/wikipedia";
import { retryingFetch } from "./article-proxy";
import { type ChallengeDefinition, publishDailyChallenge } from "./challenges";
import { dateSeededIndices, poolFor } from "./content";
import { type DailyChallenge, getDailyChallenge } from "./daily";
import type { Env } from "./env";

/** Wikipedia languages the Daily challenge is published for (parallel pools). */
export const SUPPORTED_DAILY_LANGUAGES = ["en", "zh-tw", "zh-cn"];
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
 */
export async function ensureDailyChallenge(
  env: Env,
  date: string,
  language: string,
): Promise<DailyChallenge | null> {
  const existing = await getDailyChallenge(env, date, language);
  if (existing !== null) return existing;

  const enPool = poolFor("en");
  const [i, j] = dateSeededIndices(enPool.length, date);

  const localizations = [];
  for (const lang of SUPPORTED_DAILY_LANGUAGES) {
    const pool = poolFor(lang);
    const pair = await resolvePair(makeLiveClient(lang), pool[i]!, pool[j]!);
    if (pair === null) continue;
    localizations.push({
      wikiLanguage: lang,
      startPageId: pair.startPageId,
      targetPageId: pair.targetPageId,
      rulesetVersion: LIVE_RULESET_VERSION,
    });
  }
  if (localizations.length === 0) return null;

  const definition: ChallengeDefinition = {
    challengeDate: date,
    startConceptId: enPool[i]!,
    targetConceptId: enPool[j]!,
    localizations,
  };
  await publishDailyChallenge(env, definition, makeLiveClient);
  return getDailyChallenge(env, date, language);
}
