import { describe, expect, it } from "vitest";
import {
  CUSTOM_DAILY_CONCEPTS,
  DAILY_CONCEPTS,
  START_POOL,
  customConceptByKey,
  customConceptTitle,
  dailyConceptTitle,
  dateSeededPair,
  hashString,
  pickCustomConcept,
  pickTwoDistinct,
  poolFor,
} from "../src/content";
import { GENERATED_LANGUAGES, LANG_DAILY_TITLES, LANG_POOLS } from "../src/content-langs";

describe("content pool", () => {
  it("has non-trivial pools for en and zh-tw and falls back to en", () => {
    expect(START_POOL.en!.length).toBeGreaterThanOrEqual(10);
    expect(START_POOL["zh"]!.length).toBeGreaterThanOrEqual(10);
    expect(poolFor("EN")).toBe(START_POOL.en);
    expect(poolFor("zh-TW")).toBe(START_POOL["zh"]); // zh variant → zh pool
    expect(poolFor("zh")).toBe(START_POOL["zh"]);
    expect(poolFor("ja")).toBe(LANG_POOLS.ja); // generated language → its own pool
    expect(poolFor("xx")).toBe(START_POOL.en); // unknown → en fallback
  });

  it("has a large, clean pool for every generated language", () => {
    for (const lang of GENERATED_LANGUAGES) {
      const pool = LANG_POOLS[lang]!;
      expect(pool.length, lang).toBeGreaterThan(500);
      expect(new Set(pool).size, lang).toBe(pool.length); // de-duplicated
      // A title with ":" can never be reached (the game treats such links as namespaced).
      expect(pool.filter((t) => t.includes(":")), lang).toEqual([]);
    }
  });

  it("names each Daily concept per language, or null when an edition lacks it", () => {
    const concept = DAILY_CONCEPTS[0]!;
    expect(dailyConceptTitle(concept, "en")).toBe(concept.en);
    expect(dailyConceptTitle(concept, "zh-tw")).toBe(concept.zh);
    expect(dailyConceptTitle(concept, "ZH-CN")).toBe(concept.zh);
    for (const lang of GENERATED_LANGUAGES) {
      expect(dailyConceptTitle(concept, lang), lang).toBe(LANG_DAILY_TITLES[lang]![concept.en] ?? null);
    }
    expect(dailyConceptTitle(concept, "xx")).toBeNull();
    // Nearly every concept exists in every edition, so the Daily is rarely missing a language.
    for (const lang of GENERATED_LANGUAGES) {
      const named = DAILY_CONCEPTS.filter((c) => dailyConceptTitle(c, lang) !== null).length;
      expect(named, lang).toBeGreaterThanOrEqual(DAILY_CONCEPTS.length - 2);
    }
  });

  it("pickTwoDistinct never returns the same index, across the whole range", () => {
    const pool = ["a", "b", "c", "d", "e"];
    for (let i = 0; i < pool.length; i += 1) {
      for (let j = 0; j < pool.length; j += 1) {
        const seq = [i / pool.length, j / (pool.length - 1)];
        let k = 0;
        const [start, target] = pickTwoDistinct(pool, () => seq[k++ % seq.length]!);
        expect(start).not.toBe(target);
        expect(pool).toContain(start);
        expect(pool).toContain(target);
      }
    }
  });

  it("dateSeededPair is deterministic per date and distinct", () => {
    const pool = START_POOL.en!;
    const a = dateSeededPair(pool, "2026-11-21");
    const b = dateSeededPair(pool, "2026-11-21");
    const c = dateSeededPair(pool, "2026-11-22");
    expect(a).toEqual(b); // stable for the same date
    expect(a[0]).not.toBe(a[1]); // distinct start/target
    expect(a).not.toEqual(c); // different date → (very likely) different pair
  });

  it("has a large zh pool and a smaller curated en pool", () => {
    expect(START_POOL.zh!.length).toBeGreaterThan(500);
    expect(new Set(START_POOL.zh).size).toBe(START_POOL.zh!.length); // de-duplicated
    expect(START_POOL.en!.length).toBeGreaterThanOrEqual(40);
  });

  it("DAILY_CONCEPTS are aligned, distinct, and non-empty per language", () => {
    expect(DAILY_CONCEPTS.length).toBeGreaterThanOrEqual(20);
    for (const c of DAILY_CONCEPTS) {
      expect(c.en.length).toBeGreaterThan(0);
      expect(c.zh.length).toBeGreaterThan(0);
    }
    // en keys are unique so dateSeededIndices maps to a stable concept.
    const enKeys = DAILY_CONCEPTS.map((c) => c.en);
    expect(new Set(enKeys).size).toBe(enKeys.length);
  });

  it("hashString is stable and unsigned", () => {
    expect(hashString("x")).toBe(hashString("x"));
    expect(hashString("2026-11-21")).toBeGreaterThanOrEqual(0);
  });
});

describe("custom daily concepts", () => {
  it("resolves per-language titles and sits out languages with none", () => {
    const baby = customConceptByKey("嬰兒");
    expect(baby).not.toBeNull();
    expect(customConceptTitle(baby!, "en")).toBe("Infant");
    expect(customConceptTitle(baby!, "ja")).toBe("赤ちゃん");
    expect(customConceptTitle(baby!, "zh-tw")).toBe("嬰兒"); // zh variants share the zh title
    expect(customConceptTitle(baby!, "zh-cn")).toBe("嬰兒");
    expect(customConceptTitle(baby!, "xx")).toBeNull();
  });

  it("every concept keys on its zh title and has unique keys", () => {
    expect(CUSTOM_DAILY_CONCEPTS.length).toBeGreaterThanOrEqual(1);
    for (const c of CUSTOM_DAILY_CONCEPTS) {
      expect(c.key.length).toBeGreaterThan(0);
      expect(c.titles.zh).toBe(c.key); // the stored key is the zh title
    }
    const keys = CUSTOM_DAILY_CONCEPTS.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length); // so a stored pick round-trips to one concept
  });

  it("pickCustomConcept draws over the whole pool and returns that element", () => {
    let askedLength = -1;
    const picked = pickCustomConcept((n) => {
      askedLength = n;
      return 0;
    });
    expect(askedLength).toBe(CUSTOM_DAILY_CONCEPTS.length);
    expect(picked).toBe(CUSTOM_DAILY_CONCEPTS[0]);
    const last = pickCustomConcept(() => CUSTOM_DAILY_CONCEPTS.length - 1);
    expect(last).toBe(CUSTOM_DAILY_CONCEPTS[CUSTOM_DAILY_CONCEPTS.length - 1]);
  });

  it("customConceptByKey returns null for a retired key", () => {
    expect(customConceptByKey("not-a-real-key")).toBeNull();
  });
});
