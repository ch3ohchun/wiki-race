import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_NAME,
  captureOwnerKey,
  getBest,
  getChosenName,
  getOwnerKey,
  getPlayerName,
  setPlayerName,
  updateBest,
} from "./player";

describe("the player's record in this browser", () => {
  beforeEach(() => localStorage.clear());

  it("remembers the owner key from a ?ownerkey= link, and otherwise has none", () => {
    expect(getOwnerKey()).toBeNull();
    expect(captureOwnerKey("?wiki=en")).toBe(false); // no ownerkey in the query
    expect(captureOwnerKey("")).toBe(false);
    expect(getOwnerKey()).toBeNull();

    expect(captureOwnerKey("?ownerkey=abc123&wiki=en")).toBe(true);
    expect(getOwnerKey()).toBe("abc123");
    expect(captureOwnerKey("?ownerkey=%20")).toBe(false); // blank key ignored, keeps the old one
    expect(getOwnerKey()).toBe("abc123");
  });

  it("keeps the name and the bests together in one small entry", () => {
    setPlayerName("  Marco ");
    updateBest("daily", 4, 80_000);
    updateBest("politics", 3, 41_000);
    expect(Object.keys(localStorage)).toEqual(["wikirace:me"]);
    expect(JSON.parse(localStorage.getItem("wikirace:me")!)).toEqual({
      v: 1,
      name: "Marco",
      best: { daily: [4, 80_000], politics: [3, 41_000] },
    });
    expect(getPlayerName()).toBe("Marco");
    expect(getChosenName()).toBe("Marco");
  });

  it("brings over what earlier versions stored, once, and tidies up after", () => {
    localStorage.setItem("wikirace:name", "Mei");
    localStorage.setItem("wikirace:best:daily", JSON.stringify({ steps: 5, elapsedMs: 90_000 }));
    localStorage.setItem("wikirace:best:solo", "{broken");
    localStorage.setItem("wikirace:locale", "zh-TW"); // not ours: left alone

    expect(getChosenName()).toBe("Mei");
    expect(getBest("daily")).toEqual({ steps: 5, elapsedMs: 90_000 });
    expect(getBest("solo")).toBeNull();
    expect(Object.keys(localStorage).sort()).toEqual(["wikirace:locale", "wikirace:me"]);
  });

  it("treats a cleared name as no name", () => {
    setPlayerName("Mei");
    setPlayerName("   ");
    expect(getPlayerName()).toBe(DEFAULT_NAME);
    expect(getChosenName()).toBeNull();
  });

  it("only replaces a best with a better run: fewer steps, then faster", () => {
    expect(updateBest("solo", 5, 60_000)).toEqual({ best: { steps: 5, elapsedMs: 60_000 }, isNewBest: true });
    expect(updateBest("solo", 6, 10_000).isNewBest).toBe(false);
    expect(updateBest("solo", 5, 50_000).isNewBest).toBe(true);
    expect(getBest("solo")).toEqual({ steps: 5, elapsedMs: 50_000 });
  });

  it("starts fresh if the entry is unreadable", () => {
    localStorage.setItem("wikirace:me", "{oops");
    expect(getPlayerName()).toBe(DEFAULT_NAME);
    expect(getBest("daily")).toBeNull();
  });
});
