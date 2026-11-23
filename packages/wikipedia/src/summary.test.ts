import { describe, expect, it } from "vitest";
import { leadSummary, textWidth, withoutParentheticals } from "./summary";

/** An article as the sanitizer leaves it: parser output wrapper, lead, then sections. */
function article(lead: string, rest = "<h2>History</h2><p>Later text that is not the lead at all.</p>"): string {
  return `<div class="mw-parser-output">${lead}${rest}</div>`;
}

describe("leadSummary", () => {
  it("takes the lead's opening sentence, past the infobox, notes and reference marks", () => {
    const html = article(
      '<div role="note" class="hatnote">本文介紹的是一般概念。關於其他用法，請見技術 (消歧義)。</div>' +
        '<table class="infobox"><tbody><tr><td><p>資訊框裡的一段很長的說明文字，不是導言。</p></td></tr></tbody></table>' +
        '<p class="mw-empty-elt"></p>' +
        "<p><b>技術</b>（英語：<i>technology</i>）是指人類對機器、硬體或人造器皿的運用，但它也可以包含更廣的架構，" +
        '如系統、組織方法學和技巧<sup class="reference">[1]</sup>。它是知識進化的主體。</p>',
    );
    expect(leadSummary(html)).toBe(
      "技術是指人類對機器、硬體或人造器皿的運用，但它也可以包含更廣的架構，如系統、組織方法學和技巧。",
    );
  });

  it("drops etymology and pronunciation asides, nested ones too", () => {
    const html = article(
      "<p><b>Politics</b> (from Ancient Greek πολιτικά (politiká) 'affairs of the cities') is the set of " +
        "activities that are associated with making decisions in groups. It is studied in political science.</p>",
    );
    expect(leadSummary(html)).toBe(
      "Politics is the set of activities that are associated with making decisions in groups.",
    );
  });

  it("doesn't end a sentence at an abbreviation or an initial", () => {
    const html = article(
      "<p>The U.S. Army, led by Dr. Jane Smith and J. R. Doe, approx. three million strong, is the land " +
        "service branch of the armed forces. It was formed in 1775.</p>",
    );
    expect(leadSummary(html)).toBe(
      "The U.S. Army, led by Dr. Jane Smith and J. R. Doe, approx. three million strong, is the land service branch of the armed forces.",
    );
  });

  it("adds the next sentence when the first is very short", () => {
    expect(
      leadSummary(article("<p>Paris is a city. It is the capital and the largest city of France. It is large.</p>")),
    ).toBe("Paris is a city. It is the capital and the largest city of France.");
    expect(leadSummary(article("<p>東京是城市。它是日本的首都，也是日本最大的城市與經濟中心。它很大。</p>"))).toBe(
      "東京是城市。它是日本的首都，也是日本最大的城市與經濟中心。",
    );
  });

  it("carries a lead that ends in a colon on into its list's first item", () => {
    const html = article(
      "<p>Notion polysémique, la politique recouvre : </p><ul><li>la politique en son sens large, ce qui est " +
        "relatif à l'organisation d'un État ;</li><li>un autre sens.</li></ul>",
    );
    expect(leadSummary(html)).toBe(
      "Notion polysémique, la politique recouvre : la politique en son sens large, ce qui est relatif à l'organisation d'un État ;",
    );
  });

  it("cuts a long opening at a word, within the width asked for", () => {
    const words = "word ".repeat(80).trim();
    const summary = leadSummary(article(`<p>${words}.</p>`), 60)!;
    expect(summary.endsWith("word…")).toBe(true);
    expect(textWidth(summary)).toBeLessThanOrEqual(60);

    const han = "很".repeat(200);
    const cjk = leadSummary(article(`<p>${han}。</p>`), 40)!;
    expect(cjk).toBe(`${"很".repeat(19)}…`);
  });

  it("reads only the lead, skips stray lines, and has nothing for a page without prose", () => {
    expect(leadSummary(article('<p><span id="coordinates">25°02′N 121°33′E</span></p>'))).toBeNull();
    expect(leadSummary(article("<ul><li><p>Just a list item that is long enough to count.</p></li></ul>"))).toBeNull();
    expect(leadSummary("")).toBeNull();
    // No section headings at all: the whole (short) page is the lead.
    expect(leadSummary("<p>A stub article with a single sentence.</p>")).toBe("A stub article with a single sentence.");
  });
});

describe("withoutParentheticals", () => {
  it("removes balanced asides and keeps a bracket that never closes", () => {
    expect(withoutParentheticals("a (b (c) d) e（f）g")).toBe("a  eg");
    expect(withoutParentheticals("list: 1) one")).toBe("list: 1) one");
    expect(withoutParentheticals("open (never closed")).toBe("open (never closed");
  });
});

describe("textWidth", () => {
  it("counts CJK characters as two columns", () => {
    expect(textWidth("ab")).toBe(2);
    expect(textWidth("技術")).toBe(4);
    expect(textWidth("한국어")).toBe(6);
  });
});
