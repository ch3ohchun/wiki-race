/**
 * "All Roads Lead to Politics" — a fixed-target mode (free start, target = each
 * language's Politics article). Targets are titles, resolved to page ids at
 * match start (which doubles as the existence check — a missing title disables
 * the mode for that language, per the daily-challenge rule). No schema or
 * game-core change: the target is just a constant fed to the live engine.
 * Languages beyond en/zh take their target from the generated content.
 */
import { LANG_POLITICS_TARGETS } from "./content-langs";

export const POLITICS_TARGETS: Record<string, string> = {
  en: "Politics",
  zh: "政治",
  "zh-tw": "政治",
  "zh-cn": "政治",
  ...LANG_POLITICS_TARGETS,
};

export function getPoliticsTarget(language: string): string | null {
  const code = language.toLowerCase();
  if (code.startsWith("zh")) return "政治"; // all Chinese variants share the target
  return POLITICS_TARGETS[code] ?? null;
}

export const POLITICS_RULESET_VERSION = "v1";
