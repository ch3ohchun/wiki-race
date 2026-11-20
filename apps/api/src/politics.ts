/**
 * "All Roads Lead to Politics" — a fixed-target mode (free start, target = each
 * language's Politics article). Targets are titles, resolved to page ids at
 * match start (which doubles as the existence check — a missing title disables
 * the mode for that language, per the daily-challenge rule). No schema or
 * game-core change: the target is just a constant fed to the live engine.
 */
export const POLITICS_TARGETS: Record<string, string> = {
  en: "Politics",
  zh: "政治",
  "zh-tw": "政治",
};

export function getPoliticsTarget(language: string): string | null {
  return POLITICS_TARGETS[language.toLowerCase()] ?? null;
}

export const POLITICS_RULESET_VERSION = "v1";
