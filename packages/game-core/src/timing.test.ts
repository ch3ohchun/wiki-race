import { describe, expect, it } from "vitest";
import { DEFAULT_MATCH_LIMIT_MS, FINISH_WINDOW_MS } from "./constants";
import { canFinishAt, effectiveDeadline, finishWindowDeadline, matchDeadline } from "./timing";

const START = 1_000_000;

describe("match time limit (10 min cap)", () => {
  it("defaults to a 10-minute cap", () => {
    expect(DEFAULT_MATCH_LIMIT_MS).toBe(600_000);
    expect(matchDeadline(START)).toBe(START + 600_000);
  });

  it("allows a finish before the cap and rejects after it (no first finisher yet)", () => {
    expect(canFinishAt(START + 599_000, START, null)).toBe(true);
    expect(canFinishAt(START + 600_001, START, null)).toBe(false);
  });
});

describe("finishing window (60s after first finisher)", () => {
  it("is 60 seconds", () => {
    expect(FINISH_WINDOW_MS).toBe(60_000);
    expect(finishWindowDeadline(START)).toBe(START + 60_000);
  });

  it("lets the opponent finish within 60s of the first finisher", () => {
    const firstFinishedAt = START + 10_000;
    expect(canFinishAt(firstFinishedAt + 59_000, START, firstFinishedAt)).toBe(true);
    expect(canFinishAt(firstFinishedAt + 61_000, START, firstFinishedAt)).toBe(false);
  });

  it("uses the earlier of the window and the hard cap", () => {
    // First finish near the cap: hard cap wins over the 60s window.
    const firstFinishedAt = START + 580_000;
    expect(effectiveDeadline(START, firstFinishedAt)).toBe(matchDeadline(START));
    // First finish early: the 60s window wins.
    const early = START + 10_000;
    expect(effectiveDeadline(START, early)).toBe(early + FINISH_WINDOW_MS);
  });
});
