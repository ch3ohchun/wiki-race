import { describe, expect, it } from "vitest";
import { normalizeWikiHref } from "./wiki-links";

describe("normalizeWikiHref", () => {
  it("normalizes ./ , /wiki/ and underscores", () => {
    expect(normalizeWikiHref("./Albert_Einstein")).toBe("Albert Einstein");
    expect(normalizeWikiHref("/wiki/Science")).toBe("Science");
    expect(normalizeWikiHref("Logic")).toBe("Logic");
  });

  it("rejects external, namespaced and fragment links", () => {
    expect(normalizeWikiHref("https://example.com")).toBeNull();
    expect(normalizeWikiHref("//example.com")).toBeNull();
    expect(normalizeWikiHref("mailto:a@b.com")).toBeNull();
    expect(normalizeWikiHref("./Category:Thought")).toBeNull();
    expect(normalizeWikiHref("#section")).toBeNull();
    expect(normalizeWikiHref("")).toBeNull();
  });

  it("drops query and fragment", () => {
    expect(normalizeWikiHref("./Science?action=edit")).toBe("Science");
    expect(normalizeWikiHref("./Science#History")).toBe("Science");
  });
});
