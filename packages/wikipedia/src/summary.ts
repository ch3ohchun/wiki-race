import { type HTMLElement, parse } from "node-html-parser";

/*
 * "What is this article about?" in a sentence: the opening of its lead
 * paragraph, as plain text. The game shows it under the target, so a broad
 * target such as "Technology" says what it covers. Wikipedia's first sentence
 * is written as the article's definition, which is what a player needs.
 */

/** Marks inside prose that aren't prose: reference numbers, edit links, coordinates. */
const NOISE = "sup, .reference, .noprint, .mw-editsection, #coordinates, .geo, .metadata, style";

/** Paragraphs inside these aren't the article's opening text (infobox cells, notes, captions, lists). */
const NOT_LEAD_TAGS = new Set(["table", "aside", "figure", "blockquote", "li", "dd", "dl", "ul", "ol"]);
const NOT_LEAD_CLASSES = ["hatnote", "infobox", "sidebar", "navbox", "thumb", "ambox", "metadata", "mw-empty-elt"];

/** A paragraph shorter than this (in width units, see `textWidth`) is a stray line, not the lead. */
const MIN_PARAGRAPH = 20;
/** A first sentence narrower than this is joined by the next one, if that still fits. */
const MIN_SUMMARY = 50;

/** Han, kana, hangul and full-width forms take two columns; everything else one. */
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

/** Display width: a CJK character counts 2, any other character 1. */
export function textWidth(text: string): number {
  let width = 0;
  for (const ch of text) width += isWide(ch.codePointAt(0) ?? 0) ? 2 : 1;
  return width;
}

const OPENERS = new Set(["(", "（"]);
const CLOSERS = new Set([")", "）"]);

/**
 * Drop bracketed asides — "(from Ancient Greek …)", "（英語：technology）" —
 * nested ones too. They hold etymology, pronunciation and translations, which
 * make a definition hard to read at a glance. A bracket that never closes
 * isn't an aside, so it is kept.
 */
export function withoutParentheticals(text: string): string {
  let out = "";
  let group = "";
  let depth = 0;
  for (const ch of text) {
    if (OPENERS.has(ch)) {
      depth += 1;
      group += ch;
    } else if (depth > 0) {
      group += ch;
      if (CLOSERS.has(ch)) {
        depth -= 1;
        if (depth === 0) group = "";
      }
    } else {
      out += ch;
    }
  }
  return out + group;
}

/** One line of text: runs of whitespace collapsed, no space left before a comma or full stop. */
function tidy(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/ ([,.、，。])/g, "$1")
    .trim();
}

function isLeadProse(p: HTMLElement): boolean {
  for (let el: HTMLElement | null = p; el !== null; el = el.parentNode) {
    if (el !== p && NOT_LEAD_TAGS.has((el.rawTagName ?? "").toLowerCase())) return false;
    if (NOT_LEAD_CLASSES.some((name) => el!.classList.contains(name))) return false;
  }
  return true;
}

/** Words ending in "." that don't end a sentence. */
const ABBREVIATIONS = new Set([
  "mr", "mrs", "ms", "dr", "st", "mt", "jr", "sr", "prof", "gen", "vs", "etc",
  "approx", "ca", "cf", "no", "inc", "ltd", "co", "corp", "fig", "vol", "op",
]);
const FULL_STOPS = new Set(["。", "！", "？", "｡"]);
const STOPS = new Set([".", "!", "?"]);
/** Closing quotes and brackets that belong to the sentence they follow. */
const TRAILERS = new Set(['"', "'", "”", "’", "」", "』", ")", "）", "»"]);

/** Where each sentence of `text` ends (an index just past it), in order. */
function sentenceEnds(text: string): number[] {
  const ends: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    let end: number | null = null;
    if (FULL_STOPS.has(ch)) {
      end = i + 1;
    } else if (STOPS.has(ch) && (i + 1 === text.length || /[\s"'”’»)]/.test(text[i + 1]!))) {
      const word = (/([\p{L}.]+)$/u.exec(text.slice(0, i))?.[1] ?? "").toLowerCase();
      // "Dr.", "U.S.", "e.g.", and initials: "J. R. R. Tolkien", "z. B."
      const abbreviation = ABBREVIATIONS.has(word) || word.includes(".") || /^\p{L}$/u.test(word);
      const nextChar = /^\s*(\S)/u.exec(text.slice(i + 1))?.[1] ?? "";
      const continues = /\p{Ll}/u.test(nextChar); // "approx. three" goes on
      if (ch !== "." || (!abbreviation && !continues)) end = i + 1;
    }
    if (end === null) continue;
    while (end < text.length && TRAILERS.has(text[end]!)) end += 1;
    ends.push(end);
  }
  if (ends[ends.length - 1] !== text.length) ends.push(text.length);
  return ends;
}

/** `text` cut to `maxWidth` at a word (or, in CJK, a character) boundary, with an ellipsis. */
function truncate(text: string, maxWidth: number): string {
  const chars = Array.from(text);
  let width = 0;
  let cut = 0;
  while (cut < chars.length && width + textWidth(chars[cut]!) <= maxWidth - 1) {
    width += textWidth(chars[cut]!);
    cut += 1;
  }
  let kept = chars.slice(0, cut).join("");
  const space = kept.lastIndexOf(" ");
  if (space > kept.length * 0.6) kept = kept.slice(0, space);
  return `${kept.replace(/[\s,.;:、，。；：]+$/u, "")}…`;
}

/** The opening sentence (two, when the first is very short), at most `maxWidth` wide. */
function opening(text: string, maxWidth: number): string {
  let summary = "";
  for (const end of sentenceEnds(text)) {
    const next = text.slice(0, end).trim();
    if (summary !== "" && (textWidth(summary) >= MIN_SUMMARY || textWidth(next) > maxWidth)) break;
    summary = next;
  }
  return textWidth(summary) > maxWidth ? truncate(summary, maxWidth) : summary;
}

/**
 * The opening of an article's lead paragraph as plain text, at most `maxWidth`
 * wide (a CJK character counts 2), or null when the lead has no prose. Takes
 * the sanitized article HTML; only the lead (before the first section
 * heading) is parsed, so it stays cheap on long articles.
 */
export function leadSummary(html: string, maxWidth = 200): string | null {
  const firstHeading = html.search(/<h2[\s>]/i);
  const root = parse(firstHeading > 0 ? html.slice(0, firstHeading) : html);
  for (const el of root.querySelectorAll(NOISE)) el.remove();
  for (const p of root.querySelectorAll("p")) {
    if (!isLeadProse(p)) continue;
    let text = tidy(withoutParentheticals(p.text));
    if (textWidth(text) < MIN_PARAGRAPH) continue;
    // "Politics covers:" followed by a list — the definition goes on in its first item.
    const list = p.nextElementSibling;
    if (/[:：]$/.test(text) && list !== null && /^[ou]l$/i.test(list.rawTagName ?? "")) {
      const first = list.querySelector("li");
      if (first !== null) text = tidy(`${text} ${withoutParentheticals(first.text)}`);
    }
    return opening(text, maxWidth);
  }
  return null;
}
