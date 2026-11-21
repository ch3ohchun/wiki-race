import { describe, expect, it } from "vitest";
import {
  CARD_DIMENSIONS,
  type ShareCardData,
  cardPathItems,
  renderShareCardSvg,
  stepTitleTier,
} from "./share-card";

const base: ShareCardData = {
  brand: "WikiRace",
  challengeNumber: "#42",
  startTitle: "Philosophy",
  targetTitle: "Politics",
  nickname: "Ada",
  steps: 5,
  elapsedMs: 83_000,
  percentile: 12,
  challengeUrl: "https://wikirace.app/c/2026-11-21",
};

describe("renderShareCardSvg", () => {
  it("renders each format at its exact dimensions with all fields", () => {
    for (const [format, dim] of Object.entries(CARD_DIMENSIONS)) {
      const svg = renderShareCardSvg(base, format as keyof typeof CARD_DIMENSIONS);
      expect(svg).toContain(`width="${dim.width}"`);
      expect(svg).toContain(`height="${dim.height}"`);
      expect(svg).toContain("WikiRace");
      expect(svg).toContain("#42");
      expect(svg).toContain("Philosophy");
      expect(svg).toContain("Politics");
      expect(svg).toContain("Ada");
      expect(svg).toContain("5 steps · 01:23");
      expect(svg).toContain("Beat 12% of players");
      expect(svg).toContain("https://wikirace.app/c/2026-11-21");
    }
  });

  it("shows Anonymous when the nickname is hidden", () => {
    const svg = renderShareCardSvg({ ...base, nickname: null }, "square");
    expect(svg).toContain("Anonymous");
    expect(svg).not.toContain("Ada");
  });

  it("omits the percentile line when there is insufficient data", () => {
    const svg = renderShareCardSvg({ ...base, percentile: null }, "square");
    expect(svg).not.toContain("Beat ");
  });

  it("stepTitleTier maps step counts to 10 ascending tiers", () => {
    expect(stepTitleTier(1)).toBe(0);
    expect(stepTitleTier(3)).toBe(1);
    expect(stepTitleTier(8)).toBe(4);
    expect(stepTitleTier(50)).toBe(9);
  });

  it("escapes XML-unsafe characters in titles", () => {
    const svg = renderShareCardSvg({ ...base, startTitle: "A <b> & \"c\"" }, "square");
    expect(svg).toContain("A &lt;b&gt; &amp; &quot;c&quot;");
    expect(svg).not.toContain("<b>");
  });

  it("renders the visited path as a vertical list on the card", () => {
    const svg = renderShareCardSvg({ ...base, path: ["Philosophy", "Logic", "Politics"] }, "square");
    expect(svg).toContain(">Path<");
    expect(svg).toContain("Logic"); // a path-only step (not the start/target)
  });

  it("omits the path label when no path is given", () => {
    expect(renderShareCardSvg(base, "square")).not.toContain(">Path<");
  });

  it("cardPathItems keeps the whole path when it fits", () => {
    expect(cardPathItems(["A", "B", "C"], 10)).toEqual(["A", "B", "C"]);
  });

  it("cardPathItems keeps every 3rd step (capped) when the path is too long", () => {
    const path = Array.from({ length: 20 }, (_, i) => `P${i + 1}`); // P1..P20
    expect(cardPathItems(path, 4)).toEqual(["P3", "P6", "P9", "P12"]);
  });
});
