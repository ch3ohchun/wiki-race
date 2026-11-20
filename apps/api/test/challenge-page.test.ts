import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { renderChallengePage } from "../src/challenge-page";

describe("renderChallengePage", () => {
  const html = renderChallengePage({
    title: "WikiRace Daily 2026-11-21",
    description: 'Race from "A" to <B>',
    imageUrl: "https://wikirace.app/og/2026-11-21.png",
    canonicalUrl: "https://wikirace.app/c/2026-11-21",
    appUrl: "https://wikirace.app/?daily=2026-11-21",
  });

  it("includes Open Graph and Twitter Card meta", () => {
    expect(html).toContain('<meta property="og:title" content="WikiRace Daily 2026-11-21">');
    expect(html).toContain('<meta property="og:image" content="https://wikirace.app/og/2026-11-21.png">');
    expect(html).toContain('<meta property="og:url" content="https://wikirace.app/c/2026-11-21">');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
  });

  it("escapes HTML-unsafe content in meta attributes", () => {
    expect(html).toContain("Race from &quot;A&quot; to &lt;B&gt;");
    expect(html).not.toContain("<B>");
  });
});

describe("GET /c/:date", () => {
  it("serves an HTML page with OG meta", async () => {
    const res = await SELF.fetch("https://wikirace.test/c/2026-11-21");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const body = await res.text();
    expect(body).toContain('property="og:title"');
    expect(body).toContain("/c/2026-11-21");
    expect(body).toContain("Play WikiRace");
  });
});
