import { describe, expect, it } from "vitest";
import { blockedReason, normalizeWikiHref } from "./wiki-links";

describe("normalizeWikiHref", () => {
  it("normalizes ./ , /wiki/ and underscores", () => {
    expect(normalizeWikiHref("./Albert_Einstein")).toBe("Albert Einstein");
    expect(normalizeWikiHref("/wiki/Science")).toBe("Science");
    expect(normalizeWikiHref("Logic")).toBe("Logic");
  });

  it("rejects external and fragment links", () => {
    expect(normalizeWikiHref("https://example.com")).toBeNull();
    expect(normalizeWikiHref("//example.com")).toBeNull();
    expect(normalizeWikiHref("mailto:a@b.com")).toBeNull();
    expect(normalizeWikiHref("#section")).toBeNull();
    expect(normalizeWikiHref("")).toBeNull();
  });

  it("keeps ':' titles — the article's link list decides if they are articles", () => {
    expect(normalizeWikiHref("/wiki/Mission:_Impossible")).toBe("Mission: Impossible");
    expect(normalizeWikiHref("./Category:Thought")).toBe("Category:Thought");
  });

  it("rejects red links and MediaWiki script paths", () => {
    expect(normalizeWikiHref("./Ghost_town?action=edit&redlink=1")).toBeNull();
    expect(normalizeWikiHref("/w/index.php?title=Nowhere&action=edit&redlink=1")).toBeNull();
    expect(normalizeWikiHref("/w/index.php?title=Foo")).toBeNull();
  });

  it("drops query and fragment", () => {
    expect(normalizeWikiHref("./Science?action=edit")).toBe("Science");
    expect(normalizeWikiHref("./Science#History")).toBe("Science");
  });
});

describe("blockedReason", () => {
  it("explains red links, external links and non-article links", () => {
    expect(blockedReason("/w/index.php?title=X&action=edit&redlink=1", "new")).toBe("missing");
    expect(blockedReason("./X", "new")).toBe("missing");
    expect(blockedReason("https://example.com", "external text")).toBe("external");
    expect(blockedReason("/wiki/File:Cat.jpg", "mw-file-description")).toBe("notArticle");
  });

  it("says nothing for footnotes and in-page jumps", () => {
    expect(blockedReason("#cite_note-1", "")).toBeNull();
    expect(blockedReason(null, "mw-selflink")).toBeNull();
  });
});
