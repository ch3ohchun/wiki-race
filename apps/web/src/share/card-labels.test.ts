import { SUPPORTED_LOCALES } from "@wikirace/i18n";
import { type ShareCardData, renderShareCardSvg } from "@wikirace/ui";
import { describe, expect, it } from "vitest";
import i18n from "../i18n";
import { cardLabels } from "./card-labels";

const data: ShareCardData = {
  brand: "WikiRace",
  challengeNumber: "眾潮所向",
  startTitle: "珍珠奶茶",
  targetTitle: "政治",
  nickname: "阿維 & <友>",
  steps: 12,
  elapsedMs: 412_000,
  percentile: 35,
  challengeUrl: "https://wikirace.example",
  path: ["珍珠奶茶", "臺中市", "臺灣", "日本", "東京", "江戶幕府", "德川家康", "戰國時代 (日本)", "織田信長", "天皇", "君主立憲制", "憲法", "政治"],
  title: "翻山越嶺的行者",
};

describe("cardLabels", () => {
  it("gives every locale its card words, with the placeholders left for the card", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      await i18n.changeLanguage(locale);
      const labels = cardLabels(i18n.t.bind(i18n));
      for (const [key, value] of Object.entries(labels)) {
        expect(value, `${locale} card.${key}`).not.toBe(`card.${key}`);
        expect(value.trim(), `${locale} card.${key}`).not.toBe("");
      }
      // i18next must not consume the card's own single-brace placeholders.
      expect(labels.beatPlayers).toContain("{pct}");
      expect(labels.skipped).toContain("{n}");
      expect(labels.hiddenStops).toContain("{n}");
      expect(labels.attempt).toContain("{n}");
    }
  });

  it("renders well-formed SVG in every state", async () => {
    await i18n.changeLanguage("zh-TW");
    const labels = cardLabels(i18n.t.bind(i18n));
    const gaveUp: ShareCardData = { ...data, labels, locale: "zh-TW", reached: false, percentile: null };
    delete gaveUp.title;
    const pathless: ShareCardData = { ...data, labels };
    delete pathless.path;
    const variants: ShareCardData[] = [{ ...data, labels, locale: "zh-TW" }, gaveUp, pathless];
    for (const variant of variants) {
      for (const format of ["square", "portrait", "story"] as const) {
        const doc = new DOMParser().parseFromString(renderShareCardSvg(variant, format), "image/svg+xml");
        expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
        // The escaped name reads back exactly.
        expect(doc.documentElement.textContent).toContain("阿維 & <友>");
      }
    }
  });
});
