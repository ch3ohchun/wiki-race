#!/usr/bin/env node
/* global fetch, setTimeout */
/**
 * Generate the per-language game content for the Wikipedia languages beyond
 * English and Chinese: the random-mode start pool, the Daily concept titles and
 * the "All Roads Lead to Politics" target.
 *
 * Every title comes from English Wikipedia's interlanguage link for an entry of
 * the curated English content (START_POOL.en, DAILY_CONCEPTS, "Politics"), and
 * is then checked on the target wiki: it must exist in the main namespace, not
 * be a disambiguation page, and contain no ":" (the game treats links with a
 * colon as namespaced and never lets a player follow them). Titles are written
 * in their canonical form, after redirects.
 *
 * Writes apps/api/src/content-langs.ts (generated — re-run instead of editing).
 *
 * Usage (Node 22+, run from the repo root):
 *   node apps/api/scripts/gen-lang-content.mjs
 * Set WIKI_UA to send a User-Agent with your contact details (Wikimedia policy).
 */

import { writeFileSync } from "node:fs";
import { register } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

// content.ts imports its siblings TypeScript-style, without an extension; let
// Node resolve those to the .ts files when this script loads it directly.
const resolveTsHook = `export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (error) {
    if (specifier.startsWith(".") && !/\\.[a-z]+$/i.test(specifier)) return next(specifier + ".ts", context);
    throw error;
  }
}`;
register(`data:text/javascript,${encodeURIComponent(resolveTsHook)}`);
const { DAILY_CONCEPTS, START_POOL } = await import("../src/content.ts");

export const LANGUAGES = ["ja", "ko", "es", "fr", "de", "pt", "ru", "it", "vi", "id"];

const USER_AGENT = process.env.WIKI_UA ?? "WikiRace-content-builder/1.0";
const BATCH = 50; // MediaWiki caps titles per query at 50
const PAUSE_MS = 400; // stay gentle with the API: one request at a time, spaced out

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(lang, params) {
  const url = new URL(`https://${lang}.wikipedia.org/w/api.php`);
  for (const [key, value] of Object.entries({ action: "query", format: "json", formatversion: "2", ...params })) {
    url.searchParams.set(key, value);
  }
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT, "Api-User-Agent": USER_AGENT } });
    if (res.ok) {
      await sleep(PAUSE_MS);
      return res.json();
    }
    if (res.status !== 429 && res.status < 500) throw new Error(`${url} → HTTP ${res.status}`);
    // Throttled or upstream error: honor Retry-After, else back off exponentially.
    const retryAfter = Number(res.headers.get("retry-after"));
    const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2500 * 2 ** (attempt - 1);
    console.warn(`  HTTP ${res.status} from ${lang}.wikipedia.org, retrying in ${Math.round(wait / 1000)}s`);
    await sleep(wait);
  }
  throw new Error(`${url} → gave up after retries`);
}

/** Map each requested title to the title the API settled on (normalization, then redirects). */
function resolutionMap(query, titles) {
  const step = new Map();
  for (const n of query.normalized ?? []) step.set(n.from, n.to);
  for (const r of query.redirects ?? []) step.set(r.from, r.to);
  const out = new Map();
  for (const title of titles) {
    let current = title;
    for (let hops = 0; hops < 3 && step.has(current); hops += 1) current = step.get(current);
    out.set(title, current);
  }
  return out;
}

function chunks(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** English title → the `lang` article it links to (no entry when there is none). */
async function interlanguageLinks(enTitles, lang) {
  const out = new Map();
  for (const batch of chunks(enTitles, BATCH)) {
    const data = await api("en", {
      prop: "langlinks",
      lllang: lang,
      lllimit: "max",
      redirects: "1",
      titles: batch.join("|"),
    });
    const resolved = resolutionMap(data.query, batch);
    const byTitle = new Map((data.query.pages ?? []).map((p) => [p.title, p]));
    for (const title of batch) {
      const link = byTitle.get(resolved.get(title))?.langlinks?.[0]?.title;
      if (link !== undefined) out.set(title, link);
    }
  }
  return out;
}

/** `lang` title → its canonical title, when it is a playable article (else no entry). */
async function playableTitles(titles, lang) {
  const out = new Map();
  for (const batch of chunks([...new Set(titles)], BATCH)) {
    const data = await api(lang, {
      prop: "pageprops",
      ppprop: "disambiguation",
      redirects: "1",
      titles: batch.join("|"),
    });
    const resolved = resolutionMap(data.query, batch);
    const byTitle = new Map((data.query.pages ?? []).map((p) => [p.title, p]));
    for (const title of batch) {
      const page = byTitle.get(resolved.get(title));
      if (page === undefined || page.missing || page.invalid || page.ns !== 0) continue;
      if (page.pageprops?.disambiguation !== undefined) continue;
      if (page.title.includes(":")) continue;
      out.set(title, page.title);
    }
  }
  return out;
}

async function buildLanguage(lang) {
  const conceptTitles = DAILY_CONCEPTS.map((c) => c.en);
  const enTitles = [...new Set([...START_POOL.en, ...conceptTitles, "Politics"])];
  const links = await interlanguageLinks(enTitles, lang);
  const playable = await playableTitles([...links.values()], lang);
  const translate = (en) => {
    const link = links.get(en);
    return link === undefined ? undefined : playable.get(link);
  };

  const pool = [];
  const seen = new Set();
  for (const en of START_POOL.en) {
    const title = translate(en);
    if (title !== undefined && !seen.has(title)) {
      seen.add(title);
      pool.push(title);
    }
  }
  const daily = {};
  for (const en of conceptTitles) {
    const title = translate(en);
    if (title !== undefined) daily[en] = title;
  }
  const politics = translate("Politics");
  if (politics === undefined) throw new Error(`${lang}: no playable Politics article`);
  return { pool, daily, politics };
}

function render(results, generatedOn) {
  const q = (s) => JSON.stringify(s);
  const lines = [
    "/**",
    ` * GENERATED by apps/api/scripts/gen-lang-content.mjs on ${generatedOn} — do not edit by`,
    " * hand; re-run the script. Content for the Wikipedia languages beyond en/zh, taken",
    " * from English Wikipedia's interlanguage links and checked on each target wiki.",
    " */",
    "",
    "/** Wikipedia languages with generated content, in menu order. */",
    `export const GENERATED_LANGUAGES = [${Object.keys(results).map(q).join(", ")}] as const;`,
    "",
    "/** Random-mode start pools (Solo, Quick Match, Politics start), keyed by wiki language. */",
    "export const LANG_POOLS: Record<string, string[]> = {",
  ];
  for (const [lang, r] of Object.entries(results)) {
    lines.push(`  ${lang}: [`, ...r.pool.map((t) => `    ${q(t)},`), "  ],");
  }
  lines.push(
    "};",
    "",
    "/** Daily concept titles: wiki language → English concept title → local title. */",
    "export const LANG_DAILY_TITLES: Record<string, Readonly<Record<string, string>>> = {",
  );
  for (const [lang, r] of Object.entries(results)) {
    lines.push(`  ${lang}: {`, ...Object.entries(r.daily).map(([en, t]) => `    ${q(en)}: ${q(t)},`), "  },");
  }
  lines.push(
    "};",
    "",
    "/** The Politics article each language's \"All Roads Lead to Politics\" mode targets. */",
    "export const LANG_POLITICS_TARGETS: Record<string, string> = {",
    ...Object.entries(results).map(([lang, r]) => `  ${lang}: ${q(r.politics)},`),
    "};",
    "",
  );
  return lines.join("\n");
}

async function main() {
  const results = {};
  for (const lang of LANGUAGES) {
    const r = await buildLanguage(lang);
    results[lang] = r;
    console.log(
      `${lang}: pool ${r.pool.length}/${START_POOL.en.length}, daily ${Object.keys(r.daily).length}/${DAILY_CONCEPTS.length}, politics ${r.politics}`,
    );
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  const out = path.join(here, "..", "src", "content-langs.ts");
  writeFileSync(out, render(results, new Date().toISOString().slice(0, 10)));
  console.log(`wrote ${out}`);
}

await main();
