import { SELF, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { articleCacheKey } from "../src/article-proxy";

const BASE = "https://wikirace.test";
const TODAY = new Date().toISOString().slice(0, 10);
const LANG = "it"; // a language no other test publishes a Daily in today

async function cacheArticle(pageId: number, title: string, html: string, links: string[] = []): Promise<void> {
  await env.CACHE.put(
    articleCacheKey(LANG, pageId),
    JSON.stringify({ pageId, revisionId: 1, language: LANG, title, html, links, redirectedFrom: null }),
  );
}

describe("the target's summary at the start of a game", () => {
  it("comes with today's Daily: the opening sentence of the target's article", async () => {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO challenges (id, challenge_date, start_concept_id, target_concept_id, status, published_at) VALUES (?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), TODAY, "s", "t", "published", 0)
      .run();
    const row = await env.DB.prepare("SELECT id FROM challenges WHERE challenge_date = ? AND kind = 'daily'")
      .bind(TODAY)
      .first<{ id: string }>();
    await env.DB.prepare(
      "INSERT OR IGNORE INTO challenge_localizations (id, challenge_id, wiki_language, start_page_id, target_page_id, ruleset_version, status) VALUES (?,?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), row!.id, LANG, 31, 32, "v1", "active")
      .run();
    await cacheArticle(31, "Vela", '<div class="mw-parser-output"><p>La <a href="./Tecnologia">vela</a>.</p></div>', [
      "Tecnologia",
    ]);
    await cacheArticle(
      32,
      "Tecnologia",
      '<div class="mw-parser-output"><table class="infobox"><tr><td><p>Box</p></td></tr></table>' +
        "<p>La <b>tecnologia</b> (dal greco τέχνη) è l'applicazione della conoscenza per scopi pratici.<sup>[1]</sup> " +
        "Ha una lunga storia.</p><h2>Storia</h2><p>Dopo.</p></div>",
    );

    const session = await SELF.fetch(`${BASE}/api/session`);
    const cookie = (session.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
    const res = await SELF.fetch(`${BASE}/api/daily/start?lang=${LANG}`, { method: "POST", headers: { Cookie: cookie } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { targetTitle?: string; targetSummary?: string | null };
    expect(body.targetTitle).toBe("Tecnologia");
    expect(body.targetSummary).toBe("La tecnologia è l'applicazione della conoscenza per scopi pratici.");
  });
});
