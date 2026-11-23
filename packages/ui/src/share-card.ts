/**
 * Pure result-card SVG renderer, shared by the API (for `share_cards` records)
 * and the web client (which rasterizes it to a PNG in the browser for the Web
 * Share API — no server CPU, so it stays on the free plan).
 *
 * The card is a "route map × earned title" design on paper-beige: the
 * step-based title and its badge on top, the visited path drawn as a transit
 * line below, the stats beside it. The browser rasterizes the SVG through an
 * <img>, which cannot load web fonts, so the card names system fonts only.
 */

export type CardFormat = "square" | "portrait" | "story";

/** The three social formats (PRD §5.1). */
export const CARD_DIMENSIONS: Record<CardFormat, { width: number; height: number }> = {
  square: { width: 1080, height: 1080 }, // Threads / X
  portrait: { width: 1080, height: 1350 }, // Instagram feed
  story: { width: 1080, height: 1920 }, // Stories
};

export const CARD_FORMATS = Object.keys(CARD_DIMENSIONS) as CardFormat[];

/** The words printed on the card. The app passes localized ones; English is the default. */
export interface ShareCardLabels {
  start: string;
  target: string;
  time: string;
  /**
   * The steps unit, by the locale's plural rule (Intl.PluralRules): `stepUnit`
   * for "one", `stepsUnitFew` / `stepsUnitMany` for languages with those forms
   * (Russian: шага / шагов), `stepsUnit` otherwise.
   */
  stepUnit: string;
  stepsUnit: string;
  stepsUnitFew: string;
  stepsUnitMany: string;
  /** `{pct}` is replaced by the percentile. */
  beatPlayers: string;
  /** `{n}` is replaced by how many stops were folded away. */
  skipped: string;
  /** `{n}` is replaced by how many stops are hidden (see `hideMiddleStops`). */
  hiddenStops: string;
  /** A board line's try, when its best run wasn't the first: `{n}` is the try's number. */
  attempt: string;
  notReached: string;
}

export const DEFAULT_CARD_LABELS: ShareCardLabels = {
  start: "Start",
  target: "Target",
  time: "Time",
  stepUnit: "step",
  stepsUnit: "steps",
  stepsUnitFew: "steps",
  stepsUnitMany: "steps",
  beatPlayers: "Beat {pct}% of players",
  skipped: "{n} more",
  hiddenStops: "Hidden stops: {n}",
  attempt: "try {n}",
  notReached: "Not reached",
};

/** One line of a leaderboard printed on the card. */
export interface ShareCardBoardRow {
  rank: number;
  name: string;
  steps: number;
  elapsedMs: number;
  /** Which of the player's finishes today this best run was; shown when it isn't the first. */
  attempt?: number;
  /** The player sharing the card: their line is highlighted. */
  you?: boolean;
}

/**
 * A leaderboard printed along the bottom of the card (the Daily's top 10), in
 * two columns of five. It needs a tall card: on one with no room for it under
 * the route and the stats (the square), it is left out.
 */
export interface ShareCardBoard {
  /** The heading, e.g. "Today's top 10". */
  title: string;
  /** Right of the heading: how many played, or the sharer's own place when they're below the rows. */
  note?: string;
  /** Set the note in bold ink (it's the sharer's own place). */
  noteStrong?: boolean;
  /** Best first; at most 10 are printed. */
  rows: ShareCardBoardRow[];
}

export interface ShareCardData {
  brand: string;
  /** Shown top-right: the mode or challenge name. */
  challengeNumber: string;
  startTitle: string;
  targetTitle: string;
  /** null → no name line. */
  nickname: string | null;
  steps: number;
  elapsedMs: number;
  /** null → insufficient data to show a percentile. */
  percentile: number | null;
  challengeUrl: string;
  /** The articles visited, in order (start first), drawn as the route line. */
  path?: string[];
  /** A flavor title earned for this result (e.g. from the step count). */
  title?: string;
  /** false → the player stopped before the target (gave up / lost a race). Default true. */
  reached?: boolean;
  /**
   * Show only the start and the target, folding every stop between into one
   * hidden stop. For the Daily, where everyone races the same route and the
   * card must not give the day's answer away.
   */
  hideMiddleStops?: boolean;
  /** A leaderboard to print under the route (portrait and story cards only). */
  board?: ShareCardBoard;
  labels?: Partial<ShareCardLabels>;
  /** UI locale (e.g. "zh-CN"), used to prefer Simplified or Traditional CJK fonts. */
  locale?: string;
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

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];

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

// ---------------------------------------------------------------------------
// Route stops

export type RouteStation =
  | { kind: "start"; title: string }
  | { kind: "step"; step: number; title: string }
  | { kind: "skip"; count: number; hidden?: true }
  | { kind: "end"; title: string }
  | { kind: "goal"; title: string };

/**
 * The stops drawn on the card's route line. The start and the target always
 * show, and every stop between keeps its real step number. When more than
 * `maxMiddle` stops sit between them, the first and last few stay and the rest
 * fold into one "skip" stop. When the target was not reached, the last page
 * visited stays on the line and the target is drawn as an unreached goal.
 * With `hideMiddle`, every stop between folds into one hidden stop.
 */
export function routeStations(
  path: readonly string[],
  ends: { start: string; target: string },
  reached: boolean,
  maxMiddle: number,
  hideMiddle = false,
): RouteStation[] {
  const visited = path
    .slice(1)
    .map((title, i): RouteStation => ({ kind: "step", step: i + 1, title }));
  // A finished run's last page is the target, drawn as the end stop instead.
  const middle = reached ? visited.slice(0, -1) : visited;
  const cap = Math.max(3, Math.floor(maxMiddle));
  let shown = middle;
  if (hideMiddle) {
    shown = middle.length > 0 ? [{ kind: "skip", count: middle.length, hidden: true }] : [];
  } else if (middle.length > cap) {
    const head = Math.ceil((cap - 1) / 2);
    const tail = cap - 1 - head;
    shown = [
      ...middle.slice(0, head),
      { kind: "skip", count: middle.length - head - tail },
      ...middle.slice(middle.length - tail),
    ];
  }
  const start = ends.start !== "" ? ends.start : (path[0] ?? "");
  const target = ends.target !== "" ? ends.target : reached ? (path[path.length - 1] ?? "") : "";
  return [
    { kind: "start", title: start },
    ...shown,
    reached ? { kind: "end", title: target } : { kind: "goal", title: target },
  ];
}

// ---------------------------------------------------------------------------
// Text measurement. SVG text does not wrap or shrink by itself, so the
// renderer estimates widths. Estimates lean wide: an early ellipsis is
// better than text running off the card.

function isWide(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    code >= 0x20000
  );
}

function charEm(ch: string, bold: boolean): number {
  const code = ch.codePointAt(0) ?? 0;
  if (isWide(code)) return 1;
  let em: number;
  if (ch === " " || ch === "\u00a0" || ch === "\u202f") em = 0.28;
  else if (/[0-9]/.test(ch)) em = 0.56;
  else if (/[MW]/.test(ch)) em = 0.9;
  else if (/[IJ]/.test(ch)) em = 0.32;
  else if (/[A-Z]/.test(ch)) em = 0.7;
  else if (/[mw]/.test(ch)) em = 0.85;
  else if (/[ijlft]/.test(ch)) em = 0.3;
  else if (/[a-z]/.test(ch)) em = 0.56;
  else if (/[.,:;'’!|·]/.test(ch)) em = 0.3;
  else em = 0.62;
  return bold ? em * 1.06 : em;
}

export interface TextStyle {
  bold?: boolean;
  /** Extra px between characters (SVG letter-spacing). */
  spacing?: number;
}

/** Estimated rendered width, in px, of `text` at `size` px. */
export function estimateTextWidth(text: string, size: number, style: TextStyle = {}): number {
  const chars = Array.from(text);
  const em = chars.reduce((sum, ch) => sum + charEm(ch, style.bold === true), 0);
  return em * size + Math.max(0, chars.length - 1) * (style.spacing ?? 0);
}

/** `text`, cut with an ellipsis if it would be wider than `maxWidth`. */
export function truncateToWidth(
  text: string,
  size: number,
  maxWidth: number,
  style: TextStyle = {},
): string {
  if (estimateTextWidth(text, size, style) <= maxWidth) return text;
  const chars = Array.from(text);
  while (chars.length > 0 && estimateTextWidth(`${chars.join("").trimEnd()}…`, size, style) > maxWidth) {
    chars.pop();
  }
  return `${chars.join("").trimEnd()}…`;
}

/** Split a word between CJK characters, keeping runs of other characters (e.g. "82%") whole. */
function splitWide(word: string): string[] {
  const pieces: string[] = [];
  for (const ch of Array.from(word)) {
    const last = pieces[pieces.length - 1];
    const lastChar = last === undefined ? undefined : Array.from(last).pop();
    if (
      lastChar !== undefined &&
      !isWide(ch.codePointAt(0) ?? 0) &&
      !isWide(lastChar.codePointAt(0) ?? 0)
    ) {
      pieces[pieces.length - 1] = `${last}${ch}`;
    } else {
      pieces.push(ch);
    }
  }
  return pieces;
}

/**
 * Break `text` into lines no wider than `maxWidth`, at spaces first (never at a
 * no-break space, as in French "82 %"); a word wider than a line also breaks
 * between its CJK characters. Past `maxLines`, the last line is cut with an
 * ellipsis and `truncated` is set.
 */
export function wrapText(
  text: string,
  size: number,
  maxWidth: number,
  maxLines: number,
  style: TextStyle = {},
): { lines: string[]; truncated: boolean } {
  const tokens: { text: string; spaced: boolean }[] = [];
  text
    .split(/[ \t\r\n]+/)
    .filter((word) => word !== "")
    .forEach((word, wi) => {
      const pieces = estimateTextWidth(word, size, style) <= maxWidth ? [word] : splitWide(word);
      pieces.forEach((piece, pi) => tokens.push({ text: piece, spaced: wi > 0 && pi === 0 }));
    });

  const lines: string[] = [];
  let current = "";
  for (const token of tokens) {
    const joined = current === "" ? token.text : `${current}${token.spaced ? " " : ""}${token.text}`;
    if (current === "" || estimateTextWidth(joined, size, style) <= maxWidth) {
      current = joined;
    } else {
      lines.push(current);
      current = token.text;
    }
  }
  if (current !== "") lines.push(current);

  let truncated = false;
  if (lines.length > maxLines) {
    const rest = lines.slice(maxLines - 1).join(" ");
    lines.length = maxLines - 1;
    lines.push(truncateToWidth(`${rest}…`, size, maxWidth, style));
    truncated = true;
  }
  const fitted = lines.map((line) => {
    const cut = truncateToWidth(line, size, maxWidth, style);
    if (cut !== line) truncated = true;
    return cut;
  });
  return { lines: fitted, truncated };
}

function mostlyWide(text: string): boolean {
  const chars = Array.from(text).filter((ch) => !/\s/.test(ch));
  const wide = chars.filter((ch) => isWide(ch.codePointAt(0) ?? 0)).length;
  return chars.length > 0 && wide * 2 >= chars.length;
}

/** The hero title: one big line if it fits, else two smaller lines. */
function fitHeroTitle(
  text: string,
  maxWidth: number,
): { size: number; spacing: number; lines: string[] } {
  const spacingEm = mostlyWide(text) ? 0.06 : 0;
  for (let size = 80; size >= 60; size -= 4) {
    const spacing = size * spacingEm;
    if (estimateTextWidth(text, size, { bold: true, spacing }) <= maxWidth) {
      return { size, spacing, lines: [text] };
    }
  }
  for (let size = 60; size >= 44; size -= 4) {
    const spacing = size * spacingEm;
    const wrapped = wrapText(text, size, maxWidth, 2, { bold: true, spacing });
    if (!wrapped.truncated) return { size, spacing, lines: wrapped.lines };
  }
  const spacing = 44 * spacingEm;
  return { size: 44, spacing, lines: wrapText(text, 44, maxWidth, 2, { bold: true, spacing }).lines };
}

// ---------------------------------------------------------------------------
// Rendering

const C = {
  paper: "#F2E8D5",
  ink: "#3B2A1A",
  inkSoft: "#4A3520",
  brown: "#6B4A2B",
  gold: "#9A6B00", // large text and lines only (3.9:1 on paper)
  hairline: "#C9B27C",
  yellow: "#F0C030", // fills, always with an ink outline
} as const;

const LATIN_SANS = "'Helvetica Neue', Helvetica, Arial";
const CJK_TRADITIONAL = "'PingFang TC', 'Noto Sans CJK TC', 'Noto Sans TC', 'Microsoft JhengHei', 'Heiti TC'";
const CJK_SIMPLIFIED = "'PingFang SC', 'Noto Sans CJK SC', 'Noto Sans SC', 'Microsoft YaHei', 'Heiti SC'";
const CJK_JAPANESE =
  "'Hiragino Sans', 'Hiragino Kaku Gothic ProN', 'Noto Sans CJK JP', 'Noto Sans JP', 'Yu Gothic', Meiryo";
const CJK_KOREAN = "'Apple SD Gothic Neo', 'Noto Sans CJK KR', 'Noto Sans KR', 'Malgun Gothic'";
const SERIF = "'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif";

/**
 * Latin text first, then the CJK faces with the locale's own first: Han
 * characters take different shapes in Japanese, Korean, Traditional and
 * Simplified Chinese fonts.
 */
function sansStack(locale: string | undefined): string {
  const l = (locale ?? "").toLowerCase();
  let cjk: string[];
  if (l.startsWith("ja")) cjk = [CJK_JAPANESE, CJK_TRADITIONAL, CJK_SIMPLIFIED, CJK_KOREAN];
  else if (l.startsWith("ko")) cjk = [CJK_KOREAN, CJK_TRADITIONAL, CJK_SIMPLIFIED, CJK_JAPANESE];
  else if (/^zh[-_](cn|sg|hans)/.test(l)) cjk = [CJK_SIMPLIFIED, CJK_TRADITIONAL, CJK_JAPANESE, CJK_KOREAN];
  else cjk = [CJK_TRADITIONAL, CJK_SIMPLIFIED, CJK_JAPANESE, CJK_KOREAN];
  return `${LATIN_SANS}, ${cjk.join(", ")}, sans-serif`;
}

/** The steps unit for `steps` under the locale's plural rule. */
function stepsUnitFor(labels: ShareCardLabels, steps: number, locale: string | undefined): string {
  let rule: string;
  try {
    rule = new Intl.PluralRules(locale !== undefined && locale !== "" ? locale : "en").select(steps);
  } catch {
    rule = steps === 1 ? "one" : "other"; // unknown locale tag
  }
  if (rule === "one") return labels.stepUnit;
  if (rule === "few") return labels.stepsUnitFew;
  if (rule === "many") return labels.stepsUnitMany;
  return labels.stepsUnit;
}

/** Round for compact SVG output. */
function r(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Baseline that vertically centers a line of `size` px text on `center`. */
function baseline(center: number, size: number): number {
  return r(center + size * 0.36);
}

interface TextOpts {
  x: number;
  y: number;
  size: number;
  fill: string;
  serif?: boolean;
  weight?: number;
  anchor?: "start" | "middle" | "end";
  spacing?: number;
}

function textEl(content: string, o: TextOpts): string {
  const attrs = [
    `x="${r(o.x)}"`,
    `y="${r(o.y)}"`,
    `class="${o.serif === true ? "d" : "s"}"`,
    `font-size="${r(o.size)}"`,
    o.weight !== undefined ? `font-weight="${o.weight}"` : "",
    o.anchor !== undefined && o.anchor !== "start" ? `text-anchor="${o.anchor}"` : "",
    o.spacing !== undefined && o.spacing > 0 ? `letter-spacing="${r(o.spacing)}"` : "",
    `fill="${o.fill}"`,
  ].filter((a) => a !== "");
  return `<text ${attrs.join(" ")}>${content}</text>`;
}

function diamond(cx: number, cy: number, side: number, fill: string, stroke: string, strokeWidth: number): string {
  const h = side / 2;
  return `<rect x="${-h}" y="${-h}" width="${side}" height="${side}" transform="translate(${r(cx)} ${r(cy)}) rotate(45)" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}"/>`;
}

/** The title badge, drawn in a 260-unit box: earned (with tier numeral) or empty. */
function badge(x: number, y: number, size: number, tier: number | null): string {
  const earned = tier !== null;
  const line = earned ? C.ink : C.brown;
  const parts = [
    `<circle cx="130" cy="130" r="126" fill="none" stroke="${C.brown}" stroke-width="3"/>`,
    `<circle cx="130" cy="130" r="113" fill="none" stroke="${C.hairline}" stroke-width="2"/>`,
  ];
  if (earned) {
    parts.push(
      `<path d="M190.8 69.2 L150 130 L190.8 190.8 L130 150 L69.2 190.8 L110 130 L69.2 69.2 L130 110 Z" fill="none" stroke="${C.brown}" stroke-width="3" stroke-linejoin="round"/>`,
    );
  }
  parts.push(
    `<path d="M130 10 L146 114 L250 130 L146 146 L130 250 L114 146 L10 130 L114 114 Z" fill="${earned ? C.yellow : C.paper}" stroke="${line}" stroke-width="3" stroke-linejoin="round"${earned ? "" : ' stroke-dasharray="8 7"'}/>`,
    `<circle cx="130" cy="130" r="56" fill="${C.paper}" stroke="${line}" stroke-width="3"/>`,
  );
  if (earned) {
    const numeral = ROMAN[Math.min(Math.max(tier, 0), ROMAN.length - 1)]!;
    // Fit the numeral inside the 112-unit center disc ("VIII" is the widest).
    const fontSize = Math.min(64, 76 / estimateTextWidth(numeral, 1, { bold: true }));
    parts.push(
      textEl(numeral, { x: 130, y: baseline(130, fontSize), size: fontSize, fill: C.ink, serif: true, weight: 700, anchor: "middle" }),
    );
  }
  return `<g transform="translate(${r(x)} ${r(y)}) scale(${Math.round((size / 260) * 10000) / 10000})">${parts.join("")}</g>`;
}

/** One line with the percentage ("82%", or "82 %" with a no-break space) set in bold ink. */
function emphasizePercent(line: string, pct: number | null): string {
  const match = pct === null ? null : new RegExp(`${pct}[\\u00a0\\u202f ]?%`).exec(line);
  if (match === null) return escapeXml(line);
  const at = match.index;
  const bold = match[0];
  return `${escapeXml(line.slice(0, at))}<tspan font-weight="700" fill="${C.ink}">${escapeXml(bold)}</tspan>${escapeXml(line.slice(at + bold.length))}`;
}

function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

// Layout (px). The card is 1080 wide in every format; only the height changes.
const PAD_X = 84;
const BADGE = 168;
const END_H = 80; // start / end stop
const STOP_H = 54; // a middle stop or the fold
const MIN_GAP = 6;
const MAX_GAP = 20;
// The leaderboard band: a heading, then up to two columns of five lines.
const BOARD_MAX_ROWS = 10;
const BOARD_PER_COLUMN = 5;
const BOARD_HEAD_H = 50;
const BOARD_ROW_H = 40;
const BOARD_COL_GAP = 48;
/** Between the route/stats and the board (a rule runs through its middle). */
const BOARD_GAP = 40;
/** The route and the stats need at least this much height; less, and the board is left out. */
const MIN_ROUTE_REGION = 440;

function boardHeight(board: ShareCardBoard | undefined): number {
  const rows = Math.min(board?.rows.length ?? 0, BOARD_MAX_ROWS);
  return rows === 0 ? 0 : BOARD_HEAD_H + Math.min(rows, BOARD_PER_COLUMN) * BOARD_ROW_H;
}

/** The leaderboard band, drawn from `top` down between `x0` and `x1`. */
function renderBoard(
  board: ShareCardBoard,
  box: { top: number; x0: number; x1: number },
  labels: ShareCardLabels,
  locale: string | undefined,
): string[] {
  const out: string[] = [];
  const { top, x0, x1 } = box;
  const rows = board.rows.slice(0, BOARD_MAX_ROWS);
  const columns = rows.length > BOARD_PER_COLUMN ? 2 : 1;
  const colW = (x1 - x0 - (columns - 1) * BOARD_COL_GAP) / columns;

  const headY = baseline(top + BOARD_HEAD_H / 2 - 4, 28);
  const strong = board.noteStrong === true;
  const note = board.note !== undefined && board.note !== "" ? board.note : null;
  const noteW = note === null ? 0 : estimateTextWidth(note, 24, { bold: strong });
  const title = truncateToWidth(board.title, 28, x1 - x0 - (note === null ? 0 : Math.min(noteW, (x1 - x0) / 2) + 32), {
    bold: true,
  });
  out.push(textEl(escapeXml(title), { x: x0, y: headY, size: 28, fill: C.ink, weight: 700 }));
  if (note !== null) {
    const fitted = truncateToWidth(note, 24, x1 - x0 - estimateTextWidth(title, 28, { bold: true }) - 32, {
      bold: strong,
    });
    out.push(
      textEl(escapeXml(fitted), {
        x: x1,
        y: headY,
        size: 24,
        fill: strong ? C.ink : C.brown,
        anchor: "end",
        ...(strong ? { weight: 700 } : {}),
      }),
    );
  }

  rows.forEach((row, i) => {
    const cx = x0 + Math.floor(i / BOARD_PER_COLUMN) * (colW + BOARD_COL_GAP);
    const rowTop = top + BOARD_HEAD_H + (i % BOARD_PER_COLUMN) * BOARD_ROW_H;
    const center = rowTop + BOARD_ROW_H / 2;
    const you = row.you === true;
    if (you) {
      out.push(
        `<rect x="${r(cx - 12)}" y="${r(rowTop + 3)}" width="${r(colW + 24)}" height="${BOARD_ROW_H - 6}" rx="8" fill="${C.yellow}" stroke="${C.ink}" stroke-width="2"/>`,
      );
    }
    const tries = (row.attempt ?? 1) > 1 ? ` · ${labels.attempt.replace("{n}", String(row.attempt))}` : "";
    const result = `${row.steps} ${stepsUnitFor(labels, row.steps, locale)} · ${formatElapsed(row.elapsedMs)}${tries}`;
    const resultW = estimateTextWidth(result, 24);
    const nameX = cx + 52;
    out.push(
      textEl(String(row.rank), {
        x: cx + 36,
        y: baseline(center, 26),
        size: 26,
        fill: you ? C.ink : C.gold,
        serif: true,
        weight: 700,
        anchor: "end",
      }),
      textEl(escapeXml(truncateToWidth(row.name, 26, cx + colW - resultW - 18 - nameX, { bold: you })), {
        x: nameX,
        y: baseline(center, 26),
        size: 26,
        fill: you ? C.ink : C.inkSoft,
        weight: you ? 700 : 500,
      }),
      textEl(escapeXml(result), { x: cx + colW, y: baseline(center, 24), size: 24, fill: you ? C.ink : C.brown, anchor: "end" }),
    );
  });
  return out;
}

/** Render a result card as an SVG string for the given format. */
export function renderShareCardSvg(data: ShareCardData, format: CardFormat): string {
  const { width, height } = CARD_DIMENSIONS[format];
  const L: ShareCardLabels = { ...DEFAULT_CARD_LABELS, ...data.labels };
  const reached = data.reached !== false;
  const steps = Math.max(0, Math.floor(data.steps));
  // Stories keep clear of the app chrome laid over their top and bottom.
  const safe = format === "story" ? 250 : PAD_X;

  const x0 = PAD_X;
  const x1 = width - PAD_X;
  const textX = x0 + BADGE + 36;
  const textW = x1 - textX;
  const statsRuleX = x1 - 304;
  const statsX = statsRuleX + 44;
  const statsW = x1 - statsX;
  const routeRight = statsRuleX - 44;
  const railX = x0 + 36;
  const stopTextX = x0 + 98;

  const out: string[] = [];

  // Frame: double rule with diamond corners.
  out.push(
    `<rect width="${width}" height="${height}" fill="${C.paper}"/>`,
    `<rect x="37" y="37" width="${width - 74}" height="${height - 74}" fill="none" stroke="${C.gold}" stroke-width="2"/>`,
    `<rect x="50.5" y="50.5" width="${width - 101}" height="${height - 101}" fill="none" stroke="${C.hairline}" stroke-width="1"/>`,
    ...[
      [37, 37],
      [width - 37, 37],
      [37, height - 37],
      [width - 37, height - 37],
    ].map(([cx, cy]) => diamond(cx!, cy!, 20, C.gold, C.paper, 3)),
  );

  // Header: brand + mode.
  const headerY = safe + 26;
  const brand = data.brand.toUpperCase();
  const brandSpacing = 9;
  out.push(textEl(escapeXml(brand), { x: x0, y: headerY, size: 30, fill: C.gold, serif: true, weight: 700, spacing: brandSpacing }));
  if (data.challengeNumber !== "") {
    const room = x1 - x0 - estimateTextWidth(brand, 30, { bold: true, spacing: brandSpacing }) - 48;
    const mode = truncateToWidth(data.challengeNumber, 26, room, { spacing: 2 });
    out.push(textEl(escapeXml(mode), { x: x1, y: headerY, size: 26, fill: C.brown, anchor: "end", spacing: 2 }));
  }

  // Hero: badge + name + earned title (or "not reached") + tier pips.
  const heroTop = safe + 76;
  const tier = reached ? stepTitleTier(steps) : null;
  const nickname = data.nickname !== null && data.nickname.trim() !== "" ? truncateToWidth(data.nickname.trim(), 30, textW) : null;
  const heroText = reached ? (data.title ?? "") : L.notReached;
  const fit = heroText !== "" ? fitHeroTitle(heroText, textW) : null;
  const titleLineH = fit !== null ? fit.size * 1.2 : 0;
  const nickH = nickname !== null ? 46 : 0;
  const titleH = fit !== null ? fit.lines.length * titleLineH : 0;
  const pipsH = tier !== null ? 40 : 0;
  const blockH = nickH + titleH + pipsH;
  const heroH = Math.max(BADGE, blockH);
  const blockTop = heroTop + (heroH - blockH) / 2;

  out.push(badge(x0, heroTop + (heroH - BADGE) / 2, BADGE, tier));
  if (nickname !== null) {
    out.push(textEl(escapeXml(nickname), { x: textX, y: baseline(blockTop + 20, 30), size: 30, fill: C.brown, weight: 500 }));
  }
  if (fit !== null) {
    fit.lines.forEach((line, i) => {
      const center = blockTop + nickH + titleLineH * (i + 0.5);
      out.push(
        textEl(escapeXml(line), {
          x: textX,
          y: baseline(center, fit.size),
          size: fit.size,
          fill: reached ? C.ink : C.brown,
          weight: 700,
          spacing: fit.spacing,
        }),
      );
    });
  }
  if (tier !== null) {
    const pipsY = blockTop + nickH + titleH + 14 + 13;
    for (let i = 0; i < STEP_TITLE_COUNT; i += 1) {
      const cx = textX + 10 + i * 30;
      out.push(i === tier ? diamond(cx, pipsY, 16, C.yellow, C.ink, 2) : diamond(cx, pipsY, 12, "none", C.gold, 2));
    }
  }

  const dividerY = heroTop + heroH + 32;
  out.push(`<line x1="${x0}" y1="${r(dividerY) + 0.5}" x2="${x1}" y2="${r(dividerY) + 0.5}" stroke="${C.gold}" stroke-width="1"/>`);

  // Footer: where to play.
  const urlY = height - safe - 4;
  const url = truncateToWidth(displayUrl(data.challengeUrl), 24, x1 - x0, { spacing: 1 });
  if (url !== "") {
    out.push(textEl(escapeXml(url), { x: width / 2, y: urlY, size: 24, fill: C.brown, anchor: "middle", spacing: 1 }));
  }

  // Route line + stats share the space between the divider and the footer;
  // a leaderboard, when given and the card is tall enough, takes the bottom.
  const regionTop = dividerY + 32;
  const fullRegionH = urlY - 24 - 28 - regionTop;
  const boardH = boardHeight(data.board);
  const showBoard = boardH > 0 && fullRegionH - boardH - BOARD_GAP >= MIN_ROUTE_REGION;
  const regionH = showBoard ? fullRegionH - boardH - BOARD_GAP : fullRegionH;
  if (showBoard) {
    const ruleY = regionTop + regionH + BOARD_GAP / 2;
    out.push(
      `<line x1="${x0}" y1="${r(ruleY) + 0.5}" x2="${x1}" y2="${r(ruleY) + 0.5}" stroke="${C.hairline}" stroke-width="1"/>`,
      ...renderBoard(data.board!, { top: regionTop + regionH + BOARD_GAP, x0, x1 }, L, data.locale),
    );
  }

  const maxMiddle = Math.floor((regionH - 2 * END_H - MIN_GAP) / (STOP_H + MIN_GAP));
  const ends = { start: data.startTitle, target: data.targetTitle };
  let stations: RouteStation[];
  if (data.path !== undefined && data.path.length > 0) {
    stations = routeStations(data.path, ends, reached, maxMiddle, data.hideMiddleStops === true);
  } else {
    // No path given: fold every step between the ends.
    const between = reached ? steps - 1 : steps;
    const fold: RouteStation =
      data.hideMiddleStops === true
        ? { kind: "skip", count: between, hidden: true }
        : { kind: "skip", count: between };
    stations = [
      { kind: "start", title: ends.start },
      ...(between > 0 ? [fold] : []),
      reached ? { kind: "end", title: ends.target } : { kind: "goal", title: ends.target },
    ];
  }

  const middleCount = stations.length - 2;
  const gap = Math.min(
    MAX_GAP,
    Math.max(MIN_GAP, (regionH - 2 * END_H - middleCount * STOP_H) / (middleCount + 1)),
  );
  const routeH = 2 * END_H + middleCount * STOP_H + (middleCount + 1) * gap;
  let y = regionTop + Math.max(0, (regionH - routeH) / 2);
  const placed = stations.map((station) => {
    const h = station.kind === "start" || station.kind === "end" || station.kind === "goal" ? END_H : STOP_H;
    const box = { station, top: y, bottom: y + h, center: y + h / 2 };
    y += h + gap;
    return box;
  });

  // The line: solid yellow through the stops reached, broken at a fold,
  // dotted on to a goal that was never reached.
  const rails: [number, number][] = [];
  let runTop: number | null = null;
  let runBottom = 0;
  let lastReachedY = placed[0]!.center;
  for (const p of placed) {
    if (p.station.kind === "goal") break;
    if (p.station.kind === "skip") {
      if (runTop !== null) rails.push([runTop, p.top + 6]);
      runTop = p.bottom - 6;
      runBottom = runTop;
      lastReachedY = runTop;
      continue;
    }
    if (runTop === null) runTop = p.center;
    runBottom = p.center;
    lastReachedY = p.center;
  }
  if (runTop !== null && runBottom > runTop) rails.push([runTop, runBottom]);
  for (const [top, bottom] of rails) {
    out.push(
      `<rect x="${railX - 9}" y="${r(top)}" width="18" height="${r(bottom - top)}" rx="9" fill="${C.yellow}" stroke="${C.ink}" stroke-width="3"/>`,
    );
  }
  const goal = placed.find((p) => p.station.kind === "goal");
  if (goal !== undefined) {
    out.push(
      `<line x1="${railX}" y1="${r(lastReachedY)}" x2="${railX}" y2="${r(goal.center)}" stroke="${C.brown}" stroke-width="5" stroke-linecap="round" stroke-dasharray="0.1 13"/>`,
    );
  }

  for (const p of placed) {
    const s = p.station;
    if (s.kind === "skip") {
      for (const dy of [-12, 0, 12]) {
        out.push(`<circle cx="${railX}" cy="${r(p.center + dy)}" r="4" fill="${C.ink}"/>`);
      }
      const label = (s.hidden === true ? L.hiddenStops : L.skipped).replace("{n}", String(s.count));
      out.push(
        textEl(escapeXml(truncateToWidth(label, 26, routeRight - stopTextX)), {
          x: stopTextX,
          y: baseline(p.center, 26),
          size: 26,
          fill: C.brown,
        }),
      );
      continue;
    }

    if (s.kind === "step") {
      out.push(`<circle cx="${railX}" cy="${r(p.center)}" r="12" fill="${C.paper}" stroke="${C.ink}" stroke-width="4"/>`);
      const number = String(s.step).padStart(2, "0");
      const numberW = estimateTextWidth(number, 28, { bold: true });
      const titleX = stopTextX + numberW + 18;
      out.push(
        textEl(number, { x: stopTextX, y: baseline(p.center, 28), size: 28, fill: C.gold, serif: true, weight: 700 }),
        textEl(escapeXml(truncateToWidth(s.title, 32, routeRight - titleX)), {
          x: titleX,
          y: baseline(p.center, 32),
          size: 32,
          fill: C.inkSoft,
          weight: 500,
        }),
      );
      continue;
    }

    // start / end / goal: a big stop with a label over the title.
    const nodeY = p.top + END_H / 2;
    if (s.kind === "start") {
      out.push(`<circle cx="${railX}" cy="${r(nodeY)}" r="25.5" fill="${C.paper}" stroke="${C.ink}" stroke-width="5"/>`);
    } else if (s.kind === "end") {
      out.push(
        `<circle cx="${railX}" cy="${r(nodeY)}" r="28" fill="${C.ink}"/>`,
        diamond(railX, nodeY, 20, C.yellow, C.yellow, 0),
      );
    } else {
      out.push(
        `<circle cx="${railX}" cy="${r(nodeY)}" r="25.5" fill="${C.paper}" stroke="${C.brown}" stroke-width="4" stroke-dasharray="6 6"/>`,
      );
    }
    const label = s.kind === "start" ? L.start : s.kind === "end" ? L.target : `${L.target} · ${L.notReached}`;
    out.push(
      textEl(escapeXml(truncateToWidth(label, 24, routeRight - stopTextX)), {
        x: stopTextX,
        y: baseline(p.top + 15, 24),
        size: 24,
        fill: C.brown,
      }),
      textEl(escapeXml(truncateToWidth(s.title, 42, routeRight - stopTextX, { bold: true })), {
        x: stopTextX,
        y: baseline(p.top + 55, 42),
        size: 42,
        fill: s.kind === "goal" ? C.brown : C.ink,
        weight: 700,
      }),
    );
  }

  // Stats: steps, time, percentile — centered beside the route. The unit sits
  // beside the number, or under it when a long unit ("Schritte") would shrink
  // the number too far.
  const unit = truncateToWidth(stepsUnitFor(L, steps, data.locale), 40, statsW, { bold: true });
  const digits = String(steps);
  const digitsEm = estimateTextWidth(digits, 1, { bold: true });
  const unitW = estimateTextWidth(unit, 40, { bold: true });
  const besideSize = Math.floor((statsW - 14 - unitW) / digitsEm);
  const unitBelow = besideSize < 150;
  const numberSize = Math.min(200, Math.max(64, unitBelow ? Math.floor(statsW / digitsEm) : besideSize));
  const numberH = numberSize * 0.72;
  const unitH = unitBelow ? 52 : 0;
  const pctText = data.percentile === null ? null : L.beatPlayers.replace("{pct}", String(data.percentile));
  const pctLines = pctText === null ? [] : wrapText(pctText, 28, statsW, 3).lines;
  const statsH = numberH + unitH + 30 + 30 + 6 + 52 + (pctLines.length > 0 ? 24 + pctLines.length * 38 : 0);
  const statsTop = regionTop + (regionH - statsH) / 2;

  out.push(
    `<line x1="${statsRuleX + 0.5}" y1="${r(statsTop - 10)}" x2="${statsRuleX + 0.5}" y2="${r(statsTop + statsH + 10)}" stroke="${C.gold}" stroke-width="1"/>`,
  );
  const numberBaseline = statsTop + numberH;
  const numberW = estimateTextWidth(digits, numberSize, { bold: true });
  out.push(
    textEl(digits, { x: statsX, y: numberBaseline, size: numberSize, fill: C.gold, serif: true, weight: 700 }),
    unitBelow
      ? textEl(escapeXml(unit), { x: statsX, y: numberBaseline + 48, size: 40, fill: C.ink, weight: 700 })
      : textEl(escapeXml(unit), { x: statsX + numberW + 14, y: numberBaseline, size: 40, fill: C.ink, weight: 700 }),
  );
  const timeTop = numberBaseline + unitH + 30;
  out.push(
    textEl(escapeXml(L.time), { x: statsX, y: baseline(timeTop + 15, 24), size: 24, fill: C.brown }),
    textEl(formatElapsed(data.elapsedMs), { x: statsX, y: timeTop + 30 + 6 + 52, size: 72, fill: C.ink, serif: true }),
  );
  const pctTop = timeTop + 30 + 6 + 52 + 24;
  pctLines.forEach((line, i) => {
    out.push(
      textEl(emphasizePercent(line, data.percentile), {
        x: statsX,
        y: baseline(pctTop + 38 * (i + 0.5), 28),
        size: 28,
        fill: C.inkSoft,
      }),
    );
  });

  const lang = data.locale !== undefined && data.locale !== "" ? ` xml:lang="${escapeXml(data.locale)}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"${lang}>
<style>.s{font-family:${sansStack(data.locale)}}.d{font-family:${SERIF}}</style>
${out.join("\n")}
</svg>`;
}
