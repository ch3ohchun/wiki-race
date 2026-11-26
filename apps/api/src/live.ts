import { WikipediaClient, normalizeTitle, wikiTarget } from "@wikirace/wikipedia";
import { retryingFetch } from "./article-proxy";
import {
  type ChallengeDefinition,
  type ClientFactory,
  publishDailyChallenge,
  validateLocalization,
} from "./challenges";
import {
  DAILY_CONCEPTS,
  customConceptByKey,
  customConceptTitle,
  dailyConceptTitle,
  dateSeededIndices,
  pickCustomConcept,
} from "./content";
import { GENERATED_LANGUAGES } from "./content-langs";
import { type DailyChallenge, getDailyChallenge } from "./daily";
import type { Env } from "./env";
import { getPoliticsTarget } from "./politics";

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

/** Whether `language` has a stored localization (active or disabled) for the date's `kind`. */
async function hasLocalization(
  env: Env,
  date: string,
  language: string,
  kind = "daily",
): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT 1 AS found
       FROM challenges c
       JOIN challenge_localizations cl ON cl.challenge_id = c.id
      WHERE c.challenge_date = ? AND cl.wiki_language = ? AND c.kind = ?`,
  )
    .bind(date, language, kind)
    .first<{ found: number }>();
  return row !== null;
}

/** Wikipedia languages the Custom Daily is published for (same set as the Daily). */
export const SUPPORTED_CUSTOM_DAILY_LANGUAGES: readonly string[] = SUPPORTED_DAILY_LANGUAGES;
export const CUSTOM_RULESET_VERSION = "v1";

/**
 * Committed fallback key for the unlisted Custom Daily link. The mode isn't on the
 * menu; only a request carrying this key (or the env override) may start it, so
 * the owner controls who gets the link. Safe to commit: this is a private repo and
 * the key lives only in the Worker, never in the browser bundle. Override via the
 * CUSTOM_DAILY_KEY secret to rotate the link without redeploying code.
 */
const DEFAULT_CUSTOM_DAILY_KEY = "2bb065908f2a63df30cc5d6d323ca594";

/** The active Custom Daily key — the CUSTOM_DAILY_KEY secret, else the committed default. */
export function customDailyKey(env: Env): string {
  return env.CUSTOM_DAILY_KEY ?? DEFAULT_CUSTOM_DAILY_KEY;
}

/** Constant-time-ish equality so a wrong key can't be timed out character by character. */
export function customKeyMatches(env: Env, provided: string | null): boolean {
  const expected = customDailyKey(env);
  if (provided === null || provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
  return diff === 0;
}

/**
 * A crypto-backed uniform index in [0, length). `length` is the (tiny) concept
 * count, so modulo bias is negligible. Injected in tests for a deterministic pick.
 */
function cryptoIndex(length: number): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0]! % length;
}

/**
 * Decide (and persist) the Custom Daily's start concept for a date, atomically.
 * The first request proposes a random concept and races to INSERT the challenge
 * row; the UNIQUE (date, kind) index lets exactly one win. Everyone then reads
 * back the winning row, so every language and request for the day shares one
 * start — and the pick only comes into being when the first player arrives, so
 * it can't be computed from the source ahead of time.
 */
async function ensureCustomChallengeRow(
  env: Env,
  date: string,
  pickIndex: (length: number) => number,
  now: number,
): Promise<{ id: string; startKey: string }> {
  const read = () =>
    env.DB.prepare(
      "SELECT id, start_concept_id FROM challenges WHERE challenge_date = ? AND kind = 'custom'",
    )
      .bind(date)
      .first<{ id: string; start_concept_id: string }>();

  const found = await read();
  if (found !== null) return { id: found.id, startKey: found.start_concept_id };

  const concept = pickCustomConcept(pickIndex);
  await env.DB.prepare(
    "INSERT OR IGNORE INTO challenges (id, challenge_date, start_concept_id, target_concept_id, kind, status, published_at) VALUES (?,?,?,?,?,?,?)",
  )
    .bind(crypto.randomUUID(), date, concept.key, "Politics", "custom", "published", now)
    .run();

  // Ours, or a concurrent winner's — either way the row now exists.
  const row = await read();
  return { id: row!.id, startKey: row!.start_concept_id };
}

/**
 * Ensure today's Custom Daily ("每日客製") for a language: a server-picked random
 * start raced to the language's Politics article. The start is chosen once per
 * date (see ensureCustomChallengeRow) and shared across languages; a language
 * whose article fails validation sits the day out (→ null), exactly like the
 * Daily. Publishing is idempotent per (date, language).
 */
export async function ensureCustomDaily(
  env: Env,
  date: string,
  language: string,
  makeClient: ClientFactory = makeLiveClient,
  pickIndex: (length: number) => number = cryptoIndex,
): Promise<DailyChallenge | null> {
  const lang = language.toLowerCase();
  const existing = await getDailyChallenge(env, date, lang, "custom");
  if (existing !== null) return existing;
  if (!SUPPORTED_CUSTOM_DAILY_LANGUAGES.includes(lang)) return null;

  const { id: challengeId, startKey } = await ensureCustomChallengeRow(env, date, pickIndex, Date.now());
  // If the concept was retired from the pool after it was chosen for the day, fall
  // back to the stored key as its own Chinese title (the key IS the zh title), so
  // the day stays playable in Chinese. Other languages, whose titles we no longer
  // have, sit the day out — and any already-published ones keep working (the
  // getDailyChallenge short-circuit above returns their stored localization).
  const concept = customConceptByKey(startKey) ?? { key: startKey, titles: { zh: startKey } };

  const startTitle = customConceptTitle(concept, lang);
  const targetTitle = getPoliticsTarget(lang);
  if (startTitle === null || targetTitle === null) return null; // no equivalent article today

  // Already published for this language but disabled: don't re-validate per request.
  if (await hasLocalization(env, date, lang, "custom")) return null;

  const pair = await resolvePair(makeClient(lang), startTitle, targetTitle);
  if (pair === null) return null;

  const status = await validateLocalization(
    {
      wikiLanguage: lang,
      startPageId: pair.startPageId,
      targetPageId: pair.targetPageId,
      rulesetVersion: CUSTOM_RULESET_VERSION,
    },
    makeClient(lang),
  );
  await env.DB.prepare(
    "INSERT OR IGNORE INTO challenge_localizations (id, challenge_id, wiki_language, start_page_id, target_page_id, ruleset_version, status) VALUES (?,?,?,?,?,?,?)",
  )
    .bind(crypto.randomUUID(), challengeId, lang, pair.startPageId, pair.targetPageId, CUSTOM_RULESET_VERSION, status)
    .run();

  return getDailyChallenge(env, date, lang, "custom");
}
