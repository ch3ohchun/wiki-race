import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  CARD_DIMENSIONS,
  CARD_FORMATS,
  type ShareCardData,
  generateShareCards,
  renderShareCardSvg,
} from "../src/share-card";

const data: ShareCardData = {
  brand: "WikiRace",
  challengeNumber: "Daily 2026-11-21",
  startTitle: "Philosophy",
  targetTitle: "Science",
  nickname: "Alice",
  steps: 4,
  elapsedMs: 65_000,
  percentile: 10,
  challengeUrl: "https://wikirace.app/c/2026-11-21",
};

describe("share card rendering", () => {
  it("renders all three formats with correct dimensions and all fields", () => {
    for (const format of CARD_FORMATS) {
      const svg = renderShareCardSvg(data, format);
      const { width, height } = CARD_DIMENSIONS[format];
      expect(svg).toContain(`width="${width}"`);
      expect(svg).toContain(`height="${height}"`);
      expect(svg).toContain("WIKIRACE");
      expect(svg).toContain("Daily 2026-11-21");
      expect(svg).toContain("Philosophy");
      expect(svg).toContain("Science");
      expect(svg).toContain("Alice");
      expect(svg).toContain(">4</text>");
      expect(svg).toContain(">steps</text>");
      expect(svg).toContain("01:05"); // 65s
      expect(svg).toContain("Beat");
      expect(svg).toContain("10%");
      expect(svg).toContain("wikirace.app/c/2026-11-21");
    }
  });

  it("hides the nickname when null", () => {
    const svg = renderShareCardSvg({ ...data, nickname: null }, "square");
    expect(svg).not.toContain("Alice");
    expect(svg).not.toContain("Anonymous");
  });

  it("omits percentile when there is insufficient data", () => {
    const svg = renderShareCardSvg({ ...data, percentile: null }, "square");
    expect(svg).not.toContain("Beat ");
  });

  it("escapes XML-unsafe characters in titles", () => {
    const svg = renderShareCardSvg({ ...data, startTitle: "A & B <x>" }, "square");
    expect(svg).toContain("A &amp; B &lt;x&gt;");
    expect(svg).not.toContain("<x>");
  });

  it("records all three formats in share_cards", async () => {
    const matchId = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO matches (id, mode, wiki_language, start_page_id, target_page_id, ruleset_version, status) VALUES (?,?,?,?,?,?,?)",
    )
      .bind(matchId, "daily", "en", 100, 200, "v1", "finished")
      .run();

    const cards = await generateShareCards(env, matchId, data);
    expect(cards.map((c) => c.format).sort()).toEqual(["portrait", "square", "story"]);

    const { results } = await env.DB.prepare(
      "SELECT format, object_key FROM share_cards WHERE match_id = ? ORDER BY format",
    )
      .bind(matchId)
      .all<{ format: string; object_key: string }>();
    expect(results.map((r) => r.format)).toEqual(["portrait", "square", "story"]);
    expect(results.every((r) => r.object_key.endsWith(".png"))).toBe(true);
  });
});
