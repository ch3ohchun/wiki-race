import { beforeEach, describe, expect, it } from "vitest";
import { MAX_GHOSTS, getGhostRun, ghostKey, saveGhostRun } from "./ghost-store";

describe("ghost-store", () => {
  beforeEach(() => localStorage.clear());

  it("keys by mode + language + route", () => {
    expect(ghostKey("daily", "zh", 10, 99)).toBe("wikirace:ghost:daily:zh:10:99");
    expect(ghostKey("daily", "zh", 10, 99)).not.toBe(ghostKey("daily", "en", 10, 99));
  });

  it("returns null when there is no ghost for the key", () => {
    expect(getGhostRun(ghostKey("solo", "en", 1, 2))).toBeNull();
  });

  it("saves the first run and reads it back", () => {
    const key = ghostKey("daily", "en", 1, 9);
    const run = { steps: 4, path: [{ toPageId: 9, relativeMs: 1200 }] };
    expect(saveGhostRun(key, run)).toBe(true);
    expect(getGhostRun(key)).toEqual(run);
  });

  it("only overwrites when the new run has fewer steps", () => {
    const key = ghostKey("daily", "en", 1, 9);
    saveGhostRun(key, { steps: 4, path: [{ toPageId: 9, relativeMs: 1000 }] });

    // Worse (more steps) → keep the old best.
    expect(saveGhostRun(key, { steps: 6, path: [{ toPageId: 9, relativeMs: 500 }] })).toBe(false);
    expect(getGhostRun(key)?.steps).toBe(4);

    // Better (fewer steps) → replace.
    expect(saveGhostRun(key, { steps: 3, path: [{ toPageId: 9, relativeMs: 800 }] })).toBe(true);
    expect(getGhostRun(key)?.steps).toBe(3);
  });

  it("tolerates corrupt stored data", () => {
    const key = ghostKey("solo", "en", 1, 2);
    localStorage.setItem(key, "{not json");
    expect(getGhostRun(key)).toBeNull();
  });

  it("keeps only the most recent routes' ghosts, so storage stays small", () => {
    // Two ghosts from before the cap existed are adopted, then the oldest go first.
    localStorage.setItem(ghostKey("solo", "en", 900, 1), JSON.stringify({ steps: 2, path: [] }));
    localStorage.setItem(ghostKey("solo", "en", 901, 1), JSON.stringify({ steps: 2, path: [] }));
    for (let i = 0; i < MAX_GHOSTS; i++) {
      saveGhostRun(ghostKey("politics", "en", i, 9), { steps: 3, path: [{ toPageId: 9, relativeMs: 900 }] });
    }
    const ghosts = Object.keys(localStorage).filter((k) => k.startsWith("wikirace:ghost:"));
    expect(ghosts).toHaveLength(MAX_GHOSTS);
    expect(getGhostRun(ghostKey("solo", "en", 900, 1))).toBeNull();
    expect(getGhostRun(ghostKey("politics", "en", 0, 9))?.steps).toBe(3);
    expect(getGhostRun(ghostKey("politics", "en", MAX_GHOSTS - 1, 9))?.steps).toBe(3);
  });
});
