import {
  CARD_FORMATS,
  type CardFormat,
  type ShareCardData,
  renderShareCardSvg,
} from "@wikirace/ui";
import type { Env } from "./env";

// Re-export the shared card renderer so existing importers (and the web client)
// have one source of truth. Rasterization to PNG happens in the browser
// (apps/web) to stay on the free plan; the server only emits SVG + DB records.
export {
  CARD_DIMENSIONS,
  CARD_FORMATS,
  type CardFormat,
  type ShareCardData,
  renderShareCardSvg,
} from "@wikirace/ui";

export interface GeneratedCard {
  format: CardFormat;
  svg: string;
  objectKey: string;
}

/**
 * Generate all three card formats for a match and record them in `share_cards`.
 * The SVG is produced server-side; the PNG is rasterized client-side (browser
 * canvas, free plan). `object_key` stays as the path the PNG would live at if an
 * R2-backed pipeline is added later.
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
