import { describe, expect, it } from "vitest";
import { LinkSnapshot } from "./snapshot";

describe("LinkSnapshot — legal link determination", () => {
  const snapshot = new LinkSnapshot([
    { pageId: 1, linkedPageIds: [2, 3] },
    { pageId: 2, linkedPageIds: [1, 4] },
    { pageId: 3, linkedPageIds: [4] },
    { pageId: 4, linkedPageIds: [] },
  ]);

  it("accepts a move along a listed link", () => {
    expect(snapshot.isLegalMove(1, 2)).toBe(true);
    expect(snapshot.isLegalMove(2, 4)).toBe(true);
  });

  it("rejects a move to a non-linked page", () => {
    expect(snapshot.isLegalMove(1, 4)).toBe(false);
  });

  it("rejects a move from an unknown page", () => {
    expect(snapshot.isLegalMove(99, 1)).toBe(false);
  });

  it("knows which pages exist in the snapshot", () => {
    expect(snapshot.hasPage(1)).toBe(true);
    expect(snapshot.hasPage(99)).toBe(false);
  });
});
