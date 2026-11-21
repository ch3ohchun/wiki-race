/**
 * Pure result-card SVG renderer, shared by the API (for `share_cards` records)
 * and the web client (which rasterizes it to a PNG in the browser for the Web
 * Share API — no server CPU, so it stays on the free plan). Never includes the
 * navigation path (PRD §5.1).
 */

export type CardFormat = "square" | "portrait" | "story";

/** The three social formats (PRD §5.1). */
export const CARD_DIMENSIONS: Record<CardFormat, { width: number; height: number }> = {
  square: { width: 1080, height: 1080 }, // Threads / X
  portrait: { width: 1080, height: 1350 }, // Instagram feed
  story: { width: 1080, height: 1920 }, // Stories
};

export const CARD_FORMATS = Object.keys(CARD_DIMENSIONS) as CardFormat[];

export interface ShareCardData {
  brand: string;
  challengeNumber: string;
  startTitle: string;
  targetTitle: string;
  /** null → nickname hidden (anonymous). */
  nickname: string | null;
  steps: number;
  elapsedMs: number;
  /** null → insufficient data to show a percentile. */
  percentile: number | null;
  challengeUrl: string;
  /** The articles visited, in order (shown on the card when provided). */
  path?: string[];
}

/** One-line path for the card; long paths collapse the middle. */
export function formatCardPath(path: string[]): string {
  const joined = path.join(" → ");
  if (joined.length <= 56 || path.length < 3) return joined;
  return `${path[0]} → … → ${path[path.length - 1]}`;
}

const XML_ESCAPES: Record<string, string> = {
  "<": "&lt;",
  ">": "&gt;",
  "&": "&amp;",
  "'": "&apos;",
  '"': "&quot;",
};

export function escapeXml(value: string): string {
  return value.replace(/[<>&'"]/g, (c) => XML_ESCAPES[c] ?? c);
}

export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = String(Math.floor(total / 60)).padStart(2, "0");
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

/** Render a result card as an SVG string (light theme) for the given format. */
export function renderShareCardSvg(data: ShareCardData, format: CardFormat): string {
  const { width, height } = CARD_DIMENSIONS[format];
  const nickname = data.nickname ?? "Anonymous";
  const font = 'font-family="sans-serif"';
  const percentileLine =
    data.percentile === null
      ? ""
      : `<text x="80" y="${height - 220}" font-size="36" fill="#3366cc" ${font}>Top ${data.percentile}%</text>`;
  const pathLine =
    data.path !== undefined && data.path.length > 0
      ? `<text x="80" y="${height - 160}" font-size="30" fill="#64748b" ${font}>${escapeXml(formatCardPath(data.path))}</text>`
      : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="#ffffff"/>
  <rect x="18" y="18" width="${width - 36}" height="${height - 36}" rx="28" fill="none" stroke="#e2e8f0" stroke-width="4"/>
  <text x="80" y="150" font-size="64" font-weight="bold" fill="#0f172a" ${font}>${escapeXml(data.brand)}</text>
  <text x="80" y="212" font-size="34" fill="#64748b" ${font}>${escapeXml(data.challengeNumber)}</text>
  <line x1="80" y1="250" x2="${width - 80}" y2="250" stroke="#e2e8f0" stroke-width="2"/>
  <text x="80" y="346" font-size="48" fill="#0f172a" ${font}>${escapeXml(data.startTitle)}</text>
  <text x="80" y="404" font-size="38" fill="#94a3b8" ${font}>to</text>
  <text x="80" y="468" font-size="48" font-weight="bold" fill="#0f172a" ${font}>${escapeXml(data.targetTitle)}</text>
  <text x="80" y="${height - 340}" font-size="40" fill="#334155" ${font}>${escapeXml(nickname)}</text>
  <text x="80" y="${height - 280}" font-size="56" font-weight="bold" fill="#0f172a" ${font}>${data.steps} steps · ${formatElapsed(data.elapsedMs)}</text>
  ${percentileLine}
  ${pathLine}
  <text x="80" y="${height - 90}" font-size="30" fill="#94a3b8" ${font}>${escapeXml(data.challengeUrl)}</text>
</svg>`;
}
