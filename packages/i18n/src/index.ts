import { de } from "./locales/de";
import { type Translation, en } from "./locales/en";
import { es } from "./locales/es";
import { fr } from "./locales/fr";
import { id } from "./locales/id";
import { it } from "./locales/it";
import { ja } from "./locales/ja";
import { ko } from "./locales/ko";
import { pt } from "./locales/pt";
import { ru } from "./locales/ru";
import { vi } from "./locales/vi";
import { zhCN } from "./locales/zh-CN";
import { zhTW } from "./locales/zh-TW";

export type { Translation };

/** UI locales, in the order the language menu lists them. */
export const SUPPORTED_LOCALES = [
  "en",
  "zh-TW",
  "zh-CN",
  "ja",
  "ko",
  "es",
  "fr",
  "de",
  "pt",
  "ru",
  "it",
  "vi",
  "id",
] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

/** Each locale's name in its own language, for the language menu. */
export const LOCALE_NAMES: Record<Locale, string> = {
  en: "English",
  "zh-TW": "繁體中文",
  "zh-CN": "简体中文",
  ja: "日本語",
  ko: "한국어",
  es: "Español",
  fr: "Français",
  de: "Deutsch",
  pt: "Português",
  ru: "Русский",
  it: "Italiano",
  vi: "Tiếng Việt",
  id: "Bahasa Indonesia",
};

/**
 * One language choice drives both the UI locale and the Wikipedia content
 * language — English players see English Wikipedia, 繁體 players see Traditional
 * Chinese Wikipedia, 日本語 players Japanese Wikipedia, and so on. No second picker.
 */
export const WIKI_LANGUAGE_FOR_LOCALE: Record<string, string> = {
  en: "en",
  "zh-TW": "zh-tw",
  "zh-CN": "zh-cn",
  ja: "ja",
  ko: "ko",
  es: "es",
  fr: "fr",
  de: "de",
  pt: "pt",
  ru: "ru",
  it: "it",
  vi: "vi",
  id: "id",
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/**
 * The supported locale for one BCP 47 language tag (e.g. a browser's
 * `navigator.languages` entry), or null. Chinese goes by script/region:
 * Traditional for Hant, TW, HK and MO, Simplified otherwise.
 */
export function matchLocale(tag: string): Locale | null {
  const parts = tag.trim().toLowerCase().replace(/_/g, "-").split("-");
  const language = parts[0] ?? "";
  if (language === "zh") {
    const traditional = parts.slice(1).some((p) => p === "hant" || p === "tw" || p === "hk" || p === "mo");
    return traditional ? "zh-TW" : "zh-CN";
  }
  if (language === "in") return "id"; // legacy code some Android versions still report
  return SUPPORTED_LOCALES.find((l) => l === language) ?? null;
}

/** The first supported locale among the device's preferred languages, else English. */
export function detectLocale(preferred: readonly string[]): Locale {
  for (const tag of preferred) {
    const match = matchLocale(tag);
    if (match !== null) return match;
  }
  return DEFAULT_LOCALE;
}

/**
 * UI translations. The UI locale is INDEPENDENT of the Wikipedia language a
 * player races in (that is a separate per-game parameter) — see PRD §6.1.
 */
export const resources: Record<Locale, { translation: Translation }> = {
  en: { translation: en },
  "zh-TW": { translation: zhTW },
  "zh-CN": { translation: zhCN },
  ja: { translation: ja },
  ko: { translation: ko },
  es: { translation: es },
  fr: { translation: fr },
  de: { translation: de },
  pt: { translation: pt },
  ru: { translation: ru },
  it: { translation: it },
  vi: { translation: vi },
  id: { translation: id },
};
