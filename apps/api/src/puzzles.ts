import type { ArticleLinks } from "@wikirace/game-core";

/** A server-owned puzzle: start/target + frozen legal link snapshot (PRD §4.4). */
export interface Puzzle {
  id: string;
  wikiLanguage: string;
  startPageId: number;
  targetPageId: number;
  rulesetVersion: string;
  links: ArticleLinks[];
}

/**
 * Minimal built-in puzzle set. Daily / politics / resolved-from-Wikipedia
 * puzzles are added by later tasks (T2.1, T3.5); the server always owns the
 * snapshot — clients never supply the link graph.
 */
export const PUZZLES: Record<string, Puzzle> = {
  "demo-en": {
    id: "demo-en",
    wikiLanguage: "en",
    startPageId: 1,
    targetPageId: 4,
    rulesetVersion: "v1",
    links: [
      { pageId: 1, linkedPageIds: [2, 3] },
      { pageId: 2, linkedPageIds: [1, 4] },
      { pageId: 3, linkedPageIds: [4] },
      { pageId: 4, linkedPageIds: [] },
    ],
  },
};

export function getPuzzle(id: string): Puzzle | null {
  return PUZZLES[id] ?? null;
}
