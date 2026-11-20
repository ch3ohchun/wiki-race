import { describe, expect, it } from "vitest";
import { extractInternalLinks, normalizeInternalTitle } from "./links";
import { createMockClient } from "./mock";

describe("link extraction", () => {
  it("keeps only main-namespace internal links, de-duplicated and ordered", async () => {
    const client = createMockClient("en");
    const result = await client.getArticle("Philosophy");
    expect(result.kind).toBe("article");
    if (result.kind !== "article") return;
    expect(result.article.links).toEqual(["Science", "Logic"]);
  });

  it("rejects external, namespaced and fragment links", () => {
    expect(normalizeInternalTitle("https://example.com")).toBeNull();
    expect(normalizeInternalTitle("./Category:Thought")).toBeNull();
    expect(normalizeInternalTitle("#section")).toBeNull();
    expect(normalizeInternalTitle("mailto:x@y.com")).toBeNull();
  });

  it("normalizes ./ , /wiki/ and underscores to a canonical title", () => {
    expect(normalizeInternalTitle("./Albert_Einstein")).toBe("Albert Einstein");
    expect(normalizeInternalTitle("/wiki/Albert_Einstein")).toBe("Albert Einstein");
    expect(extractInternalLinks('<a href="./A">A</a><a href="/wiki/B">B</a>')).toEqual(["A", "B"]);
  });
});

describe("WikipediaClient", () => {
  it("returns a sanitized article with cache key and metadata", async () => {
    const client = createMockClient("en");
    const result = await client.getArticle("Science");
    expect(result.kind).toBe("article");
    if (result.kind !== "article") return;
    const { article } = result;
    expect(article.pageId).toBe(200);
    expect(article.revisionId).toBe(2002);
    expect(article.cacheKey).toBe("en:200:2002");
    expect(article.links).toEqual(["Philosophy"]);
  });

  it("sanitizes fetched article HTML", async () => {
    const client = createMockClient("en");
    const result = await client.getArticle("Xss Test");
    expect(result.kind).toBe("article");
    if (result.kind !== "article") return;
    expect(result.article.html).not.toContain("<script");
    expect(result.article.html).not.toContain("onerror");
    expect(result.article.html.toLowerCase()).not.toContain("javascript:");
  });

  it("reports a redirect from fetchRaw without following it", async () => {
    const client = createMockClient("en");
    const result = await client.fetchRaw("Old Science");
    expect(result).toEqual({ kind: "redirect", from: "Old Science", to: "Science" });
  });

  it("follows redirects in getArticle", async () => {
    const client = createMockClient("en");
    const result = await client.getArticle("Old Science");
    expect(result.kind).toBe("article");
    if (result.kind !== "article") return;
    expect(result.article.title).toBe("Science");
    expect(result.article.pageId).toBe(200);
  });

  it("returns not_found for a missing page (404)", async () => {
    const client = createMockClient("en");
    const result = await client.fetchRaw("Does Not Exist");
    expect(result).toEqual({ kind: "not_found", title: "Does Not Exist" });
  });
});
