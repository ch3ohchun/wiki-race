import {
  CARD_DIMENSIONS,
  type CardFormat,
  type ShareCardData,
  renderShareCardSvg,
} from "@wikirace/ui";

/** Rasterize a result card to PNG and download it. */
export async function downloadResultCard(
  data: ShareCardData,
  format: CardFormat = "square",
): Promise<void> {
  const { width, height } = CARD_DIMENSIONS[format];
  const blob = await rasterizeSvgToPng(renderShareCardSvg(data, format), width, height);
  downloadFile(new File([blob], cardFileName(format), { type: "image/png" }));
}

/**
 * Client-side share-card image pipeline. The card is rendered as SVG (shared
 * renderer), rasterized to PNG in the browser via canvas — so no server CPU is
 * spent and the app stays on the Cloudflare free plan — then shared through the
 * Web Share API (files), falling back to a download.
 */

interface ShareFilesNavigator {
  share?: (data: { title?: string; text?: string; files?: File[] }) => Promise<void>;
  canShare?: (data: { files?: File[] }) => boolean;
}

export function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function cardFileName(format: CardFormat): string {
  return `wikirace-${format}.png`;
}

/** Browser-only: draw the SVG onto a canvas and read back a PNG blob. */
export function rasterizeSvgToPng(
  svg: string,
  width: number,
  height: number,
  doc: Document = document,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = doc.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("2D canvas context unavailable"));
        return;
      }
      ctx.drawImage(image, 0, 0, width, height);
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("canvas.toBlob returned null"));
      }, "image/png");
    };
    image.onerror = () => reject(new Error("Failed to load SVG for rasterization"));
    image.src = svgToDataUrl(svg);
  });
}

/** Browser-only: trigger a download of a File (fallback when Web Share is absent). */
export function downloadFile(file: File, doc: Document = document): void {
  const url = URL.createObjectURL(file);
  const anchor = doc.createElement("a");
  anchor.href = url;
  anchor.download = file.name;
  doc.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/**
 * Share a PNG file via the Web Share API when the platform can share files;
 * otherwise (or on cancel/failure) fall back to a download.
 */
export async function shareImageFile(
  file: File,
  content: { title: string; text: string },
  nav: ShareFilesNavigator = navigator,
  download: (file: File) => void = downloadFile,
): Promise<"shared" | "downloaded"> {
  if (typeof nav.share === "function" && nav.canShare?.({ files: [file] }) === true) {
    try {
      await nav.share({ title: content.title, text: content.text, files: [file] });
      return "shared";
    } catch {
      // user cancelled or the share failed → fall back to download
    }
  }
  download(file);
  return "downloaded";
}

export interface ShareCardDeps {
  /** Injectable for tests; defaults to the real browser canvas rasterizer. */
  rasterize?: (svg: string, width: number, height: number) => Promise<Blob>;
  nav?: ShareFilesNavigator;
  download?: (file: File) => void;
}

/**
 * Render → rasterize → share a result card in one call. Returns whether it was
 * shared natively or downloaded as a fallback.
 */
export async function shareResultCard(
  data: ShareCardData,
  format: CardFormat,
  content: { title: string; text: string },
  deps: ShareCardDeps = {},
): Promise<"shared" | "downloaded"> {
  const { width, height } = CARD_DIMENSIONS[format];
  const svg = renderShareCardSvg(data, format);
  const rasterize = deps.rasterize ?? rasterizeSvgToPng;
  const blob = await rasterize(svg, width, height);
  const file = new File([blob], cardFileName(format), { type: "image/png" });
  return shareImageFile(file, content, deps.nav ?? navigator, deps.download ?? downloadFile);
}
