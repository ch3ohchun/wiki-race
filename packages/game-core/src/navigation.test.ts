import { describe, expect, it } from "vitest";
import { type GameEvent, applyMove, initialProgress, replay } from "./navigation";
import { LinkSnapshot } from "./snapshot";

const snapshot = new LinkSnapshot([
  { pageId: 1, linkedPageIds: [2, 3] },
  { pageId: 2, linkedPageIds: [1, 4] },
  { pageId: 3, linkedPageIds: [4] },
  { pageId: 4, linkedPageIds: [] },
]);
const START = 1;
const TARGET = 4;

describe("applyMove — step counting", () => {
  it("starts at zero steps on the start page", () => {
    const p = initialProgress(START);
    expect(p.steps).toBe(0);
    expect(p.currentPageId).toBe(START);
  });

  it("adds one step per legal navigation", () => {
    const p = initialProgress(START);
    const r = applyMove(
      p,
      { actionId: "a1", fromPageId: 1, toPageId: 2, serverTime: 10 },
      snapshot,
      TARGET,
    );
    expect(r.accepted).toBe(true);
    expect(r.progress.steps).toBe(1);
    expect(r.progress.currentPageId).toBe(2);
    expect(r.finished).toBe(false);
  });

  it("counts a legal move back to a previous page as +1", () => {
    const events: GameEvent[] = [
      { kind: "navigate", actionId: "a1", fromPageId: 1, toPageId: 2, serverTime: 10 },
      { kind: "navigate", actionId: "a2", fromPageId: 2, toPageId: 1, serverTime: 20 }, // back
      { kind: "navigate", actionId: "a3", fromPageId: 1, toPageId: 2, serverTime: 30 },
      { kind: "navigate", actionId: "a4", fromPageId: 2, toPageId: 4, serverTime: 40 }, // finish
    ];
    const p = replay(events, snapshot, START, TARGET);
    expect(p.steps).toBe(4);
    expect(p.finishedAt).toBe(40);
    expect(p.path).toEqual([1, 2, 1, 2, 4]);
  });

  it("does not add steps for refresh or reconnect events", () => {
    const events: GameEvent[] = [
      { kind: "navigate", actionId: "a1", fromPageId: 1, toPageId: 2, serverTime: 10 },
      { kind: "refresh" },
      { kind: "reconnect" },
      { kind: "navigate", actionId: "a2", fromPageId: 2, toPageId: 4, serverTime: 50 },
    ];
    const p = replay(events, snapshot, START, TARGET);
    expect(p.steps).toBe(2);
    expect(p.finishedAt).toBe(50);
  });

  it("marks finished when the target is reached", () => {
    const p = initialProgress(2);
    const r = applyMove(
      p,
      { actionId: "x", fromPageId: 2, toPageId: 4, serverTime: 99 },
      snapshot,
      TARGET,
    );
    expect(r.finished).toBe(true);
    expect(r.progress.finishedAt).toBe(99);
  });

  it("treats a redirect-resolved link as a single step (no extra step)", () => {
    // Page 10 links to a redirect that resolves to canonical target 20.
    const redirectSnapshot = new LinkSnapshot([{ pageId: 10, linkedPageIds: [20] }]);
    const r = applyMove(
      initialProgress(10),
      { actionId: "r1", fromPageId: 10, toPageId: 20, serverTime: 5 },
      redirectSnapshot,
      20,
    );
    expect(r.progress.steps).toBe(1);
    expect(r.finished).toBe(true);
  });
});

describe("applyMove — rejection and duplicate handling", () => {
  it("rejects a link that leads back to the same page, without a step", () => {
    // On Wikipedia, "Steel stamp" can redirect to the "Seal" article it's linked from.
    const loops = new LinkSnapshot([{ pageId: 1, linkedPageIds: [1, 2] }]);
    const result = applyMove(initialProgress(1), { actionId: "a1", fromPageId: 1, toPageId: 1, serverTime: 0 }, loops, 9);
    expect(result).toMatchObject({ accepted: false, rejection: "same_page", finished: false });
    expect(result.progress.steps).toBe(0);
    expect(result.progress.appliedActionIds).toEqual([]);
  });

  it("rejects an illegal (non-linked) move", () => {
    const r = applyMove(
      initialProgress(1),
      { actionId: "a", fromPageId: 1, toPageId: 4, serverTime: 1 },
      snapshot,
      TARGET,
    );
    expect(r.accepted).toBe(false);
    expect(r.rejection).toBe("illegal_link");
    expect(r.progress.steps).toBe(0);
  });

  it("rejects an out-of-sync move (wrong from page)", () => {
    const r = applyMove(
      initialProgress(1),
      { actionId: "a", fromPageId: 2, toPageId: 4, serverTime: 1 },
      snapshot,
      TARGET,
    );
    expect(r.accepted).toBe(false);
    expect(r.rejection).toBe("out_of_sync");
  });

  it("applies a repeated actionId at most once (idempotent)", () => {
    let p = initialProgress(1);
    const cmd = { actionId: "dup", fromPageId: 1, toPageId: 2, serverTime: 10 };
    const first = applyMove(p, cmd, snapshot, TARGET);
    p = first.progress;
    const second = applyMove(p, cmd, snapshot, TARGET);
    expect(first.progress.steps).toBe(1);
    expect(second.rejection).toBe("duplicate");
    expect(second.progress.steps).toBe(1); // unchanged
  });

  it("ignores duplicate navigations during replay", () => {
    const events: GameEvent[] = [
      { kind: "navigate", actionId: "a1", fromPageId: 1, toPageId: 2, serverTime: 10 },
      { kind: "navigate", actionId: "a1", fromPageId: 1, toPageId: 2, serverTime: 10 }, // dup
      { kind: "navigate", actionId: "a2", fromPageId: 2, toPageId: 4, serverTime: 20 },
    ];
    const p = replay(events, snapshot, START, TARGET);
    expect(p.steps).toBe(2);
  });

  it("rejects moves after the player has finished", () => {
    const finished = applyMove(
      initialProgress(2),
      { actionId: "f", fromPageId: 2, toPageId: 4, serverTime: 1 },
      snapshot,
      TARGET,
    ).progress;
    const after = applyMove(
      finished,
      { actionId: "g", fromPageId: 4, toPageId: 1, serverTime: 2 },
      snapshot,
      TARGET,
    );
    expect(after.accepted).toBe(false);
    expect(after.rejection).toBe("already_finished");
  });
});
