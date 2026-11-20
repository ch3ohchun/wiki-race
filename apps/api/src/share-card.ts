import type { Env } from "./env";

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
  // NOTE: intentionally no navigation path — cards never leak the full path (PRD §5.1).
}

const XML_ESCAPES: Record<string, string> = {
  "<": "&lt;",
  ">": "&gt;",
  "&": "&amp;",
  "'": "&apos;",
  '"': "&quot;",
};

function escapeXml(value: string): string {
  return value.replace(/[<>&'"]/g, (c) => XML_ESCAPES[c] ?? c);
}

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = String(Math.floor(total / 60)).padStart(2, "0");
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

/** Render a result card as an SVG string for the given format. */
export function renderShareCardSvg(data: ShareCardData, format: CardFormat): string {
  const { width, height } = CARD_DIMENSIONS[format];
  const nickname = data.nickname ?? "Anonymous";
  const mid = Math.round(height * 0.4);
  const percentileLine =
    data.percentile === null
      ? ""
      : `<text x="80" y="${height - 270}" font-size="36" fill="#38bdf8" font-family="sans-serif">Top ${data.percentile}%</text>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="#0f172a"/>
  <text x="80" y="150" font-size="64" font-weight="bold" fill="#ffffff" font-family="sans-serif">${escapeXml(data.brand)}</text>
  <text x="80" y="226" font-size="36" fill="#94a3b8" font-family="sans-serif">${escapeXml(data.challengeNumber)}</text>
  <text x="80" y="${mid}" font-size="48" fill="#ffffff" font-family="sans-serif">${escapeXml(data.startTitle)}</text>
  <text x="80" y="${mid + 64}" font-size="40" fill="#64748b" font-family="sans-serif">to</text>
  <text x="80" y="${mid + 136}" font-size="48" fill="#ffffff" font-family="sans-serif">${escapeXml(data.targetTitle)}</text>
  <text x="80" y="${height - 380}" font-size="40" fill="#e2e8f0" font-family="sans-serif">${escapeXml(nickname)}</text>
  <text x="80" y="${height - 320}" font-size="56" font-weight="bold" fill="#ffffff" font-family="sans-serif">${data.steps} steps · ${formatElapsed(data.elapsedMs)}</text>
  ${percentileLine}
  <text x="80" y="${height - 110}" font-size="32" fill="#94a3b8" font-family="sans-serif">${escapeXml(data.challengeUrl)}</text>
</svg>`;
}

export interface GeneratedCard {
  format: CardFormat;
  svg: string;
  objectKey: string;
}

/**
 * Generate all three card formats for a match and record them in `share_cards`.
 * PNG rasterization + R2 upload + the async Queue pipeline are BLOCKED on the
 * free plan; the SVG + share_cards record are produced here (object_key is the
 * R2 key the PNG will live at once provisioned).
 */
export async function generateShareCards(
  env: Env,
  matchId: string,
  data: ShareCardData,
  now = Date.now(),
): Promise<GeneratedCard[]> {
  const cards: GeneratedCard[] = CARD_FORMATS.map((format) => ({
    format,
    svg: renderShareCardSvg(data, format),
    objectKey: `cards/${matchId}/${format}.png`,
  }));

  await env.DB.batch(
    cards.map((c) =>
      env.DB.prepare(
        "INSERT OR IGNORE INTO share_cards (id, match_id, template, format, object_key, created_at) VALUES (?,?,?,?,?,?)",
      ).bind(crypto.randomUUID(), matchId, "default", c.format, c.objectKey, now),
    ),
  );

  return cards;
}
