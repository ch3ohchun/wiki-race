import { describe, expect, it, vi } from "vitest";
import { downloadDataUrl, shareChallenge, withReferral } from "./share";

const content = { title: "WikiRace", text: "Beat my run!", url: "https://wikirace.app/c/2026-11-21" };

describe("shareChallenge", () => {
  it("uses the Web Share API when available", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const result = await shareChallenge(content, { share });
    expect(result).toBe("shared");
    expect(share).toHaveBeenCalledWith({
      title: content.title,
      text: content.text,
      url: content.url,
    });
  });

  it("falls back to clipboard when Web Share is unavailable", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const result = await shareChallenge(content, { clipboard: { writeText } });
    expect(result).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(`${content.text} ${content.url}`);
  });

  it("falls back to clipboard when the user cancels the share", async () => {
    const share = vi.fn().mockRejectedValue(new Error("AbortError"));
    const writeText = vi.fn().mockResolvedValue(undefined);
    const result = await shareChallenge(content, { share, clipboard: { writeText } });
    expect(result).toBe("copied");
    expect(writeText).toHaveBeenCalled();
  });

  it("says nothing was copied when there's no clipboard, or it refuses", async () => {
    expect(await shareChallenge(content, {})).toBe("unavailable");
    const writeText = vi.fn().mockRejectedValue(new Error("NotAllowedError"));
    expect(await shareChallenge(content, { clipboard: { writeText } })).toBe("unavailable");
  });
});

describe("withReferral", () => {
  it("adds anonymized campaign params without user-identifying data", () => {
    const out = withReferral("https://wikirace.app/c/2026-11-21", "threads");
    expect(out).toContain("utm_source=threads");
    expect(out).toContain("utm_medium=share");
    expect(out).toContain("utm_campaign=daily");
    expect(out).not.toMatch(/user|uid|session|email/i);
  });
});

describe("downloadDataUrl", () => {
  it("creates a download link with the right attributes and clicks it", () => {
    let captured: { href: string; download: string } | null = null;
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        captured = { href: this.getAttribute("href") ?? "", download: this.download };
      });

    downloadDataUrl("data:image/png;base64,AAAA", "wikirace-card.png");

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(captured).toEqual({ href: "data:image/png;base64,AAAA", download: "wikirace-card.png" });
    clickSpy.mockRestore();
  });
});
