/**
 * Curated pools of real, well-connected Wikipedia article titles used as the
 * start/target for the single-player live modes (Solo, Daily, Politics). Titles
 * are resolved to page ids at runtime via the Action API, so no page ids are
 * hard-coded. Hub-like articles are chosen so a path to the target usually
 * exists within the step/time limits.
 */

export const START_POOL: Record<string, string[]> = {
  en: [
    "Philosophy",
    "Science",
    "History",
    "Mathematics",
    "Music",
    "Art",
    "Technology",
    "Geography",
    "Literature",
    "Film",
    "Sport",
    "Religion",
    "Language",
    "Economics",
    "Biology",
    "Physics",
    "Chemistry",
    "Earth",
    "Internet",
    "Computer science",
  ],
  // Chinese Wikipedia is "zh" (zh.wikipedia.org); zh-TW is a UI locale, decoupled.
  zh: [
    "哲學",
    "科學",
    "歷史",
    "數學",
    "音樂",
    "藝術",
    "技術",
    "地理",
    "文學",
    "電影",
    "體育",
    "宗教",
    "語言",
    "經濟學",
    "生物學",
    "物理學",
    "化學",
    "地球",
    "網際網路",
    "電腦科學",
  ],
};

export function poolFor(language: string): string[] {
  const lang = language.toLowerCase();
  const key = lang.startsWith("zh") ? "zh" : lang; // zh-tw / zh-hant → zh
  return START_POOL[key] ?? START_POOL.en!;
}

/** Pick two distinct titles from the pool using the given [0,1) RNG. */
export function pickTwoDistinct(pool: string[], rand: () => number): [string, string] {
  if (pool.length < 2) throw new Error("pool needs at least two entries");
  const a = Math.floor(rand() * pool.length) % pool.length;
  let b = Math.floor(rand() * (pool.length - 1)) % (pool.length - 1);
  if (b >= a) b += 1; // skip index a so b !== a
  return [pool[a]!, pool[b]!];
}

/** Small deterministic string hash (FNV-1a) for date-seeded daily picks. */
export function hashString(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic distinct (start, target) index pair for a date, over `length`. */
export function dateSeededIndices(length: number, date: string): [number, number] {
  if (length < 2) throw new Error("length must be at least 2");
  const h = hashString(date);
  const a = h % length;
  let b = Math.floor(h / length) % (length - 1);
  if (b >= a) b += 1;
  return [a, b];
}

/** Deterministically pick a distinct (start, target) pair for a given date. */
export function dateSeededPair(pool: string[], date: string): [string, string] {
  const [a, b] = dateSeededIndices(pool.length, date);
  return [pool[a]!, pool[b]!];
}
