import { describe, expect, it } from "vitest";
import { CARD_DIMENSIONS, type ShareCardData, renderShareCardSvg } from "./share-card";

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
      expect(svg).toContain("Top 12%");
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
    expect(svg).not.toContain("Top ");
  });

  it("escapes XML-unsafe characters in titles", () => {
    const svg = renderShareCardSvg({ ...base, startTitle: "A <b> & \"c\"" }, "square");
    expect(svg).toContain("A &lt;b&gt; &amp; &quot;c&quot;");
    expect(svg).not.toContain("<b>");
  });

  it("renders the visited path on the card when provided", () => {
    const svg = renderShareCardSvg({ ...base, path: ["Philosophy", "Logic", "Politics"] }, "square");
    expect(svg).toContain("Philosophy → Logic → Politics");
  });

  it("omits the path line (no arrow) when no path is given", () => {
    expect(renderShareCardSvg(base, "square")).not.toContain("→");
  });

  it("collapses a long path to start → … → end", () => {
    const long = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta", "A Very Long Title Here"];
    const svg = renderShareCardSvg({ ...base, path: long }, "square");
    expect(svg).toContain("Alpha → … → A Very Long Title Here");
  });
});
