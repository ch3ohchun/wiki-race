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
  /** A flavor title earned for this result (e.g. from the step count). */
  title?: string;
}

/**
 * Path items to show on the card. If the path is longer than what fits, keep
 * only every 3rd step (3rd, 6th, 9th, 12th …) and then cap at the max.
 */
export function cardPathItems(path: string[], maxItems: number): string[] {
  if (path.length <= maxItems) return path;
  const everyThird = path.filter((_, i) => (i + 1) % 3 === 0);
  return everyThird.slice(0, maxItems);
}

function truncateTitle(title: string, max: number): string {
  return title.length > max ? `${title.slice(0, max - 1)}…` : title;
}

/**
 * Map a finishing step count to one of 10 title tiers (0 = fewest steps / most
 * efficient … 9 = most steps / most persistent). The actual title text is
 * localized in the app; this only picks the tier.
 */
const STEP_TITLE_THRESHOLDS = [2, 3, 4, 6, 8, 11, 15, 20, 30];
export const STEP_TITLE_COUNT = STEP_TITLE_THRESHOLDS.length + 1; // 10

export function stepTitleTier(steps: number): number {
  for (let i = 0; i < STEP_TITLE_THRESHOLDS.length; i += 1) {
    if (steps <= STEP_TITLE_THRESHOLDS[i]!) return i;
  }
  return STEP_TITLE_THRESHOLDS.length; // 9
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
      : `<text x="80" y="${height - 135}" font-size="34" fill="#64748b" ${font}>Beat ${data.percentile}% of players</text>`;

  // Path: a vertical list down the right side; long paths keep every 3rd step.
  const xRight = Math.round(width * 0.56);
  const pathTop = 200;
  const pathLineHeight = 44;
  const maxPathItems = Math.max(1, Math.floor((height - pathTop - 120) / pathLineHeight));
  const items =
    data.path !== undefined && data.path.length > 0 ? cardPathItems(data.path, maxPathItems) : [];
  const pathSvg =
    items.length === 0
      ? ""
      : `<text x="${xRight}" y="${pathTop - 40}" font-size="28" fill="#94a3b8" ${font}>Path</text>` +
        items
          .map(
            (title, i) =>
              `<text x="${xRight}" y="${pathTop + i * pathLineHeight}" font-size="28" fill="#334155" ${font}>${escapeXml(truncateTitle(title, 20))}</text>`,
          )
          .join("\n  ");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="#ffffff"/>
  <rect x="18" y="18" width="${width - 36}" height="${height - 36}" rx="28" fill="none" stroke="#e2e8f0" stroke-width="4"/>
  <text x="80" y="150" font-size="64" font-weight="bold" fill="#0f172a" ${font}>${escapeXml(data.brand)}</text>
  <text x="80" y="212" font-size="34" fill="#64748b" ${font}>${escapeXml(data.challengeNumber)}</text>
  <line x1="80" y1="250" x2="${xRight - 40}" y2="250" stroke="#e2e8f0" stroke-width="2"/>
  <text x="80" y="346" font-size="44" fill="#0f172a" ${font}>${escapeXml(truncateTitle(data.startTitle, 18))}</text>
  <text x="80" y="402" font-size="36" fill="#94a3b8" ${font}>to</text>
  <text x="80" y="462" font-size="44" font-weight="bold" fill="#0f172a" ${font}>${escapeXml(truncateTitle(data.targetTitle, 18))}</text>
  <text x="80" y="${height - 280}" font-size="38" fill="#334155" ${font}>${escapeXml(nickname)}</text>
  <text x="80" y="${height - 220}" font-size="52" font-weight="bold" fill="#0f172a" ${font}>${data.steps} steps · ${formatElapsed(data.elapsedMs)}</text>
  ${data.title !== undefined && data.title !== "" ? `<text x="80" y="${height - 170}" font-size="34" fill="#3366cc" ${font}>${escapeXml(data.title)}</text>` : ""}
  ${percentileLine}
  ${pathSvg}
  <text x="80" y="${height - 90}" font-size="30" fill="#94a3b8" ${font}>${escapeXml(data.challengeUrl)}</text>
</svg>`;
}
