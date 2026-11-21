import { CARD_DIMENSIONS, type ShareCardData } from "@wikirace/ui";
import { describe, expect, it, vi } from "vitest";
import {
  cardFileName,
  shareImageFile,
  shareResultCard,
  svgToDataUrl,
} from "./card-image";

const data: ShareCardData = {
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

const content = { title: "WikiRace", text: "I solved today's challenge!" };

function pngFile(name = "x.png"): File {
  return new File([new Blob(["png-bytes"], { type: "image/png" })], name, { type: "image/png" });
}

describe("svgToDataUrl", () => {
  it("encodes the svg into a reversible data URL", () => {
    const url = svgToDataUrl("<svg><text>A & B</text></svg>");
    expect(url.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(decodeURIComponent(url.split(",", 2)[1] as string)).toContain("A & B");
  });
});

describe("shareImageFile", () => {
  it("shares via the Web Share files API when the platform can share files", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const download = vi.fn();
    const nav = { share, canShare: () => true };
    const file = pngFile();

    const result = await shareImageFile(file, content, nav, download);

    expect(result).toBe("shared");
    expect(share).toHaveBeenCalledWith({ title: content.title, text: content.text, files: [file] });
    expect(download).not.toHaveBeenCalled();
  });

  it("downloads when the platform cannot share files", async () => {
    const share = vi.fn();
    const download = vi.fn();
    const nav = { share, canShare: () => false };

    const result = await shareImageFile(pngFile(), content, nav, download);

    expect(result).toBe("downloaded");
    expect(share).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledTimes(1);
  });

  it("falls back to download when the share is cancelled", async () => {
    const share = vi.fn().mockRejectedValue(new Error("cancelled"));
    const download = vi.fn();
    const nav = { share, canShare: () => true };

    const result = await shareImageFile(pngFile(), content, nav, download);

    expect(result).toBe("downloaded");
    expect(download).toHaveBeenCalledTimes(1);
  });

  it("downloads when there is no Web Share API at all", async () => {
    const download = vi.fn();
    const result = await shareImageFile(pngFile(), content, {}, download);
    expect(result).toBe("downloaded");
    expect(download).toHaveBeenCalledTimes(1);
  });
});

describe("shareResultCard", () => {
  it("rasterizes at the format's dimensions and shares a PNG file", async () => {
    const rasterize = vi.fn(async () => new Blob(["png"], { type: "image/png" }));
    const share = vi.fn().mockResolvedValue(undefined);
    let sharedFiles: File[] | undefined;
    const nav = {
      canShare: () => true,
      share: async (d: { files?: File[] }) => {
        sharedFiles = d.files;
        await share(d);
      },
    };

    const result = await shareResultCard(data, "story", content, { rasterize, nav });

    expect(result).toBe("shared");
    expect(rasterize).toHaveBeenCalledWith(
      expect.stringContaining("WikiRace"),
      CARD_DIMENSIONS.story.width,
      CARD_DIMENSIONS.story.height,
    );
    expect(sharedFiles?.[0]?.type).toBe("image/png");
    expect(sharedFiles?.[0]?.name).toBe(cardFileName("story"));
  });

  it("downloads the PNG when sharing is unavailable", async () => {
    const rasterize = vi.fn(async () => new Blob(["png"], { type: "image/png" }));
    const download = vi.fn();

    const result = await shareResultCard(data, "square", content, {
      rasterize,
      nav: {},
      download,
    });

    expect(result).toBe("downloaded");
    expect(download).toHaveBeenCalledTimes(1);
    const file = download.mock.calls[0]?.[0] as File;
    expect(file.name).toBe(cardFileName("square"));
    expect(file.type).toBe("image/png");
  });
});
