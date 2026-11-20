import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GHOST_LABEL,
  type GhostState,
  createGhostReplay,
  ghostStateAt,
  resolveOpponent,
} from "./ghost";

const path = [
  { toPageId: 2, relativeMs: 100 },
  { toPageId: 4, relativeMs: 300 },
];

describe("ghostStateAt", () => {
  it("reflects the ghost's position on the timeline", () => {
    expect(ghostStateAt(path, 1, 4, 0)).toEqual({ stepIndex: 0, currentPageId: 1, finished: false });
    expect(ghostStateAt(path, 1, 4, 100)).toEqual({ stepIndex: 1, currentPageId: 2, finished: false });
    expect(ghostStateAt(path, 1, 4, 250)).toEqual({ stepIndex: 1, currentPageId: 2, finished: false });
    expect(ghostStateAt(path, 1, 4, 300)).toEqual({ stepIndex: 2, currentPageId: 4, finished: true });
    expect(ghostStateAt(path, 1, 4, 999)).toEqual({ stepIndex: 2, currentPageId: 4, finished: true });
  });
});

describe("createGhostReplay", () => {
  afterEach(() => vi.useRealTimers());

  it("emits updates at each step's original time", () => {
    vi.useFakeTimers();
    const updates: GhostState[] = [];
    createGhostReplay(path, 1, 4, (s) => updates.push(s));

    expect(updates).toEqual([{ stepIndex: 0, currentPageId: 1, finished: false }]);
    vi.advanceTimersByTime(100);
    expect(updates.at(-1)).toEqual({ stepIndex: 1, currentPageId: 2, finished: false });
    vi.advanceTimersByTime(200); // total 300ms
    expect(updates.at(-1)).toEqual({ stepIndex: 2, currentPageId: 4, finished: true });
  });

  it("stop() cancels pending updates", () => {
    vi.useFakeTimers();
    const updates: GhostState[] = [];
    const handle = createGhostReplay(path, 1, 4, (s) => updates.push(s));
    handle.stop();
    vi.advanceTimersByTime(1000);
    expect(updates).toHaveLength(1); // only the initial state
  });
});

describe("resolveOpponent (Ghost ↔ Solo fallback)", () => {
  it("uses the ghost when available", () => {
    const ghost = {
      id: "g",
      wikiLanguage: "en",
      startPageId: 1,
      targetPageId: 4,
      rulesetVersion: "v1",
      visibility: "public",
      path,
    };
    expect(resolveOpponent({ available: true, ghost })).toEqual({ mode: "ghost", ghost });
  });

  it("falls back to Solo when no ghost is available", () => {
    expect(resolveOpponent({ available: false })).toEqual({ mode: "solo" });
  });

  it("labels ghost opponents as historical", () => {
    expect(GHOST_LABEL).toBe("歷史紀錄");
  });
});
