import { describe, expect, it } from "vitest";
import {
  CARD_DIMENSIONS,
  type ShareCardData,
  type ShareCardLabels,
  estimateTextWidth,
  renderShareCardSvg,
  routeStations,
  stepTitleTier,
  truncateToWidth,
  wrapText,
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

const zh: ShareCardLabels = {
  start: "起點",
  target: "終點",
  time: "時間",
  stepUnit: "步",
  stepsUnit: "步",
  stepsUnitFew: "步",
  stepsUnitMany: "步",
  beatPlayers: "步數贏過 {pct}% 的玩家",
  skipped: "中間 {n} 站",
  hiddenStops: "中間 {n} 站（防雷隱藏）",
  attempt: "第 {n} 次",
  notReached: "未抵達",
};

/** The card's visible text, tags and styles removed. */
function textOf(svg: string): string {
  return svg
    .replace(/<style>[\s\S]*?<\/style>/, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
}

/** Philosophy → P1 … P11 → Politics: 12 steps, 11 stops between. */
const longPath = ["Philosophy", ...Array.from({ length: 11 }, (_, i) => `P${i + 1}`), "Politics"];

describe("renderShareCardSvg", () => {
  it("renders each format at its exact dimensions with all fields", () => {
    for (const [format, dim] of Object.entries(CARD_DIMENSIONS)) {
      const svg = renderShareCardSvg(base, format as keyof typeof CARD_DIMENSIONS);
      expect(svg).toContain(`width="${dim.width}"`);
      expect(svg).toContain(`height="${dim.height}"`);
      const text = textOf(svg);
      for (const expected of ["WIKIRACE", "#42", "Philosophy", "Politics", "Ada", " 5 ", "steps", "01:23", "Beat", "12%", "of players"]) {
        expect(text).toContain(expected);
      }
      // The address is shown without its scheme.
      expect(text).toContain("wikirace.app/c/2026-11-21");
      expect(text).not.toContain("https://");
    }
  });

  it("shows no name line when the nickname is hidden", () => {
    const text = textOf(renderShareCardSvg({ ...base, nickname: null }, "square"));
    expect(text).not.toContain("Ada");
    expect(text).not.toContain("Anonymous");
  });

  it("omits the percentile line when there is insufficient data", () => {
    expect(textOf(renderShareCardSvg({ ...base, percentile: null }, "square"))).not.toContain("Beat");
  });

  it("shows the earned title with its tier numeral", () => {
    const svg = renderShareCardSvg({ ...base, title: "The Careful Sage" }, "square");
    expect(textOf(svg)).toContain("The Careful Sage");
    expect(svg).toContain(">IV</text>"); // 5 steps → tier 3 → IV
  });

  it("marks a run that never reached the target, with no title or tier", () => {
    const svg = renderShareCardSvg(
      { ...base, reached: false, title: "Should not show", path: ["Philosophy", "Logic"] },
      "square",
    );
    const text = textOf(svg);
    expect(text).toContain("Not reached");
    expect(text).toContain("Target · Not reached");
    expect(text).toContain("Logic"); // the last page visited stays on the line
    expect(text).toContain("Politics"); // the target it was heading for
    expect(text).not.toContain("Should not show");
    expect(svg).not.toMatch(/>[IVX]+<\/text>/);
  });

  it("prints localized labels", () => {
    const text = textOf(
      renderShareCardSvg({ ...base, labels: zh, locale: "zh-TW", path: ["Philosophy", "Logic", "Politics"] }, "square"),
    );
    for (const expected of ["起點", "終點", "時間", "步", "步數贏過", "12%", "的玩家"]) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain("Start");
    expect(text).not.toContain("steps");
  });

  it("prefers Simplified CJK fonts for a Simplified locale", () => {
    const tc = renderShareCardSvg({ ...base, locale: "zh-TW" }, "square");
    const sc = renderShareCardSvg({ ...base, locale: "zh-CN" }, "square");
    expect(tc.indexOf("PingFang TC")).toBeLessThan(tc.indexOf("PingFang SC"));
    expect(sc.indexOf("PingFang SC")).toBeLessThan(sc.indexOf("PingFang TC"));
  });

  it("picks the steps unit by the locale's plural rule", () => {
    const ru = { stepUnit: "шаг", stepsUnit: "шага", stepsUnitFew: "шага", stepsUnitMany: "шагов" };
    const unitFor = (steps: number) =>
      /<text [^>]*font-size="40"[^>]*>([^<]+)<\/text>/.exec(renderShareCardSvg({ ...base, steps, labels: ru, locale: "ru" }, "square"))?.[1];
    expect(unitFor(1)).toBe("шаг");
    expect(unitFor(3)).toBe("шага");
    expect(unitFor(5)).toBe("шагов");
    expect(unitFor(12)).toBe("шагов");
    expect(unitFor(21)).toBe("шаг");
  });

  it("puts a long unit under the number instead of shrinking it", () => {
    const svg = renderShareCardSvg({ ...base, steps: 12, labels: { stepsUnit: "Schritte" }, locale: "de" }, "square");
    const number = /<text x="([\d.]+)" y="([\d.]+)" class="d" font-size="([\d.]+)"[^>]*>12<\/text>/.exec(svg);
    const unit = /<text x="([\d.]+)" y="([\d.]+)"[^>]*>Schritte<\/text>/.exec(svg);
    expect(Number(number?.[3])).toBeGreaterThanOrEqual(150); // still a big number
    expect(unit?.[1]).toBe(number?.[1]); // same left edge: on its own line
    expect(Number(unit?.[2])).toBeGreaterThan(Number(number?.[2]));
  });

  it("bolds a percentage written with a no-break space", () => {
    const svg = renderShareCardSvg(
      { ...base, percentile: 35, labels: { beatPlayers: "Moins d’étapes que {pct}\u00a0% des joueurs" } },
      "square",
    );
    expect(svg).toContain(`<tspan font-weight="700" fill="#3B2A1A">35\u00a0%</tspan>`);
  });

  it("puts the locale's own CJK fonts first", () => {
    const first = (locale: string) => {
      const style = /<style>([^<]*)<\/style>/.exec(renderShareCardSvg({ ...base, locale }, "square"))?.[1] ?? "";
      return ["Hiragino Sans", "Apple SD Gothic Neo", "PingFang TC", "PingFang SC"]
        .map((font) => ({ font, at: style.indexOf(font) }))
        .sort((a, b) => a.at - b.at)[0]?.font;
    };
    expect(first("ja")).toBe("Hiragino Sans");
    expect(first("ko")).toBe("Apple SD Gothic Neo");
    expect(first("zh-TW")).toBe("PingFang TC");
    expect(first("zh-CN")).toBe("PingFang SC");
  });

  it("uses the singular unit for one step", () => {
    const text = textOf(renderShareCardSvg({ ...base, steps: 1 }, "square"));
    expect(text).toContain(" step ");
    expect(text).not.toContain("steps");
  });

  it("escapes XML-unsafe characters in titles", () => {
    const svg = renderShareCardSvg(
      { ...base, startTitle: "A <b> & \"c\"", nickname: "<i>", challengeNumber: "x & y" },
      "square",
    );
    expect(svg).toContain("A &lt;b&gt; &amp; &quot;c&quot;");
    expect(svg).toContain("&lt;i&gt;");
    expect(svg).toContain("x &amp; y");
    expect(svg).not.toContain("<b>");
    expect(svg).not.toContain("<i>");
  });

  it("draws every stop with its step number when the path fits", () => {
    const text = textOf(
      renderShareCardSvg({ ...base, steps: 3, path: ["Philosophy", "Logic", "Mathematics", "Politics"] }, "square"),
    );
    expect(text).toContain("01 Logic");
    expect(text).toContain("02 Mathematics");
    expect(text).not.toContain("more");
  });

  it("folds a long path on the square card: first 3, the fold, last 2, then the target", () => {
    const text = textOf(renderShareCardSvg({ ...base, steps: 12, path: longPath }, "square"));
    for (const shown of ["01 P1", "02 P2", "03 P3", "6 more", "10 P10", "11 P11", "Politics"]) {
      expect(text).toContain(shown);
    }
    for (const folded of ["P4", "P5", "P9"]) {
      expect(text).not.toContain(folded);
    }
  });

  it("shows more stops on taller formats", () => {
    const story = textOf(renderShareCardSvg({ ...base, steps: 12, path: longPath }, "story"));
    for (let i = 1; i <= 11; i += 1) expect(story).toContain(`P${i}`);
    expect(story).not.toContain("more");
  });

  it("folds the steps between the ends when no path is given", () => {
    expect(textOf(renderShareCardSvg(base, "square"))).toContain("4 more");
  });

  it("hides every stop between the ends when asked (the Daily's spoiler guard)", () => {
    for (const format of ["square", "story"] as const) {
      const text = textOf(renderShareCardSvg({ ...base, steps: 12, path: longPath, hideMiddleStops: true }, format));
      expect(text).toContain("Philosophy");
      expect(text).toContain("Politics");
      expect(text).toContain("Hidden stops: 11");
      expect(text).not.toMatch(/P\d/);
      expect(text).not.toContain("more");
    }
  });

  it("hides the pages visited on an unfinished run too", () => {
    const text = textOf(
      renderShareCardSvg(
        { ...base, steps: 2, reached: false, hideMiddleStops: true, path: ["Philosophy", "Logic", "Ethics"] },
        "square",
      ),
    );
    expect(text).toContain("Hidden stops: 2");
    expect(text).toContain("Target · Not reached");
    expect(text).not.toContain("Logic");
    expect(text).not.toContain("Ethics");
  });

  it("has nothing to hide on a one-step run", () => {
    const text = textOf(
      renderShareCardSvg({ ...base, steps: 1, hideMiddleStops: true, path: ["Philosophy", "Politics"] }, "square"),
    );
    expect(text).not.toContain("Hidden");
  });

  it("labels the fold as hidden when no path is given", () => {
    expect(textOf(renderShareCardSvg({ ...base, hideMiddleStops: true }, "square"))).toContain("Hidden stops: 4");
  });

  it("cuts an over-long article title with an ellipsis", () => {
    const long = "List of sovereign states and dependent territories by population density";
    const text = textOf(renderShareCardSvg({ ...base, steps: 2, path: ["Philosophy", long, "Politics"] }, "square"));
    expect(text).toContain("List of sovereign");
    expect(text).toContain("…");
    expect(text).not.toContain("population density");
  });

  describe("the leaderboard band", () => {
    const top10 = Array.from({ length: 10 }, (_, i) => ({
      rank: i + 1,
      name: `Racer ${i + 1}`,
      steps: 3 + Math.floor(i / 3),
      elapsedMs: 40_000 + i * 5_000,
      you: i === 2,
    }));
    const withBoard: ShareCardData = {
      ...base,
      path: ["Philosophy", "Ethics", "Politics"],
      hideMiddleStops: true,
      title: "Strategist",
      board: { title: "Top 10 today", note: "25 players", rows: top10 },
    };

    it("prints the top 10 in two columns on a portrait card, the sharer's line highlighted", () => {
      const svg = renderShareCardSvg(withBoard, "portrait");
      const text = textOf(svg);
      for (const expected of ["Top 10 today", "25 players", "Racer 1", "Racer 10", "3 steps · 00:40", "6 steps · 01:25"]) {
        expect(text).toContain(expected);
      }
      // One highlighted line: the sharer's (rank 3).
      expect(svg.match(/<rect [^>]*rx="8" fill="#F0C030"/g)).toHaveLength(1);
      // Two columns: rank 6 starts the right one, level with rank 1.
      const rankY = (rank: number) =>
        new RegExp(`<text x="([\\d.]+)" y="([\\d.]+)"[^>]*text-anchor="end"[^>]*>${rank}</text>`).exec(svg);
      expect(rankY(6)?.[2]).toBe(rankY(1)?.[2]);
      expect(Number(rankY(6)?.[1])).toBeGreaterThan(Number(rankY(1)?.[1]) + 300);
      // The route and the stats keep their place above it.
      expect(text).toContain("Philosophy");
      expect(text).toContain("Hidden stops: 1");
      expect(text).toContain("01:23");
    });

    it("is left out of the square card, which has no room for it", () => {
      const text = textOf(renderShareCardSvg(withBoard, "square"));
      expect(text).not.toContain("Racer 1");
      expect(text).toContain("Politics");
    });

    it("uses one wide column for a short board, and states your place in bold when you're below it", () => {
      const svg = renderShareCardSvg(
        {
          ...withBoard,
          board: {
            title: "Top 10 today",
            note: "Today's rank: #37 of 120",
            noteStrong: true,
            rows: top10.slice(0, 3).map((row) => ({ ...row, you: false })),
          },
        },
        "portrait",
      );
      expect(svg).toMatch(/font-weight="700"[^>]*>Today&apos;s rank: #37 of 120</);
      expect(svg).not.toMatch(/rx="8" fill="#F0C030"/);
      const xs = [1, 2, 3].map((rank) => new RegExp(`<text x="([\\d.]+)"[^>]*>${rank}</text>`).exec(svg)?.[1]);
      expect(new Set(xs).size).toBe(1);
    });

    it("says which try a best run was, when it wasn't the first", () => {
      const rows = top10.map((row, i) => (i === 0 ? { ...row, attempt: 3 } : row));
      const text = textOf(renderShareCardSvg({ ...withBoard, board: { title: "Top 10 today", rows } }, "portrait"));
      expect(text).toContain("3 steps · 00:40 · try 3");
      expect(text).not.toContain("try 1");
      const zhText = textOf(
        renderShareCardSvg({ ...withBoard, labels: zh, locale: "zh-TW", board: { title: "今日前 10 名", rows } }, "portrait"),
      );
      expect(zhText).toContain("3 步 · 00:40 · 第 3 次");
    });

    it("has room under the stories' tall route too", () => {
      expect(textOf(renderShareCardSvg(withBoard, "story"))).toContain("Racer 10");
    });
  });

  it("stepTitleTier maps step counts to 10 ascending tiers", () => {
    expect(stepTitleTier(1)).toBe(0);
    expect(stepTitleTier(3)).toBe(1);
    expect(stepTitleTier(8)).toBe(4);
    expect(stepTitleTier(50)).toBe(9);
  });
});

describe("routeStations", () => {
  const ends = { start: "Philosophy", target: "Politics" };

  it("keeps every stop between the ends when they fit", () => {
    expect(routeStations(["Philosophy", "Logic", "Politics"], ends, true, 6)).toEqual([
      { kind: "start", title: "Philosophy" },
      { kind: "step", step: 1, title: "Logic" },
      { kind: "end", title: "Politics" },
    ]);
  });

  it("folds the middle, keeping real step numbers", () => {
    const stations = routeStations(longPath, ends, true, 6);
    expect(stations).toEqual([
      { kind: "start", title: "Philosophy" },
      { kind: "step", step: 1, title: "P1" },
      { kind: "step", step: 2, title: "P2" },
      { kind: "step", step: 3, title: "P3" },
      { kind: "skip", count: 6 },
      { kind: "step", step: 10, title: "P10" },
      { kind: "step", step: 11, title: "P11" },
      { kind: "end", title: "Politics" },
    ]);
  });

  it("keeps the last page visited and an unreached goal when the target was not reached", () => {
    expect(routeStations(["Philosophy", "Logic", "Ethics"], ends, false, 6)).toEqual([
      { kind: "start", title: "Philosophy" },
      { kind: "step", step: 1, title: "Logic" },
      { kind: "step", step: 2, title: "Ethics" },
      { kind: "goal", title: "Politics" },
    ]);
    expect(routeStations(["Philosophy"], ends, false, 6)).toEqual([
      { kind: "start", title: "Philosophy" },
      { kind: "goal", title: "Politics" },
    ]);
  });

  it("folds every stop between into one hidden stop with hideMiddle", () => {
    expect(routeStations(longPath, ends, true, 6, true)).toEqual([
      { kind: "start", title: "Philosophy" },
      { kind: "skip", count: 11, hidden: true },
      { kind: "end", title: "Politics" },
    ]);
    expect(routeStations(["Philosophy", "Logic"], ends, false, 6, true)).toEqual([
      { kind: "start", title: "Philosophy" },
      { kind: "skip", count: 1, hidden: true },
      { kind: "goal", title: "Politics" },
    ]);
  });

  it("falls back to the path's ends when the titles are empty", () => {
    expect(routeStations(["A", "B"], { start: "", target: "" }, true, 6)).toEqual([
      { kind: "start", title: "A" },
      { kind: "end", title: "B" },
    ]);
  });
});

describe("text fitting", () => {
  it("wraps CJK text at spaces before splitting words", () => {
    expect(wrapText("步數贏過 82% 的玩家", 28, 260, 3).lines).toEqual(["步數贏過 82%", "的玩家"]);
  });

  it("breaks CJK text with no spaces between characters", () => {
    expect(wrapText("一二三四五六七八九十", 100, 450, 3)).toEqual({
      lines: ["一二三四", "五六七八", "九十"],
      truncated: false,
    });
    const cut = wrapText("一二三四五六七八九十", 100, 450, 2);
    expect(cut.truncated).toBe(true);
    expect(cut.lines).toHaveLength(2);
    expect(cut.lines[1]?.endsWith("…")).toBe(true);
  });

  it("wraps a long English title into two lines that fit", () => {
    const { lines, truncated } = wrapText("The Wanderer of a Thousand Pages", 60, 708, 2, { bold: true });
    expect(truncated).toBe(false);
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(estimateTextWidth(line, 60, { bold: true })).toBeLessThanOrEqual(708);
    }
  });

  it("truncates to the width with an ellipsis, leaving short text alone", () => {
    expect(truncateToWidth("Logic", 32, 400)).toBe("Logic");
    const cut = truncateToWidth("中華人民共和國國務院臺灣事務辦公室", 32, 200);
    expect(cut.endsWith("…")).toBe(true);
    expect(estimateTextWidth(cut, 32)).toBeLessThanOrEqual(200);
  });
});
