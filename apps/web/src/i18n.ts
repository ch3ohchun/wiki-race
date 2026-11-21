import {
  DEFAULT_LOCALE,
  type Locale,
  SUPPORTED_LOCALES,
  detectLocale,
  isLocale,
  resources,
} from "@wikirace/i18n";
import i18next from "i18next";
import { initReactI18next } from "react-i18next";

const LOCALE_KEY = "wikirace:locale";

type LocaleStorage = Pick<Storage, "getItem" | "setItem">;
type LanguageSource = { languages?: readonly string[]; language?: string };

function browserStorage(): LocaleStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null; // storage disabled (e.g. some private modes)
  }
}

function browserNavigator(): LanguageSource | undefined {
  return typeof navigator === "undefined" ? undefined : navigator;
}

/** The locale the player picked in the language menu, if any. */
export function storedLocale(storage: LocaleStorage | null = browserStorage()): Locale | null {
  try {
    const value = storage?.getItem(LOCALE_KEY) ?? null;
    return isLocale(value) ? value : null;
  } catch {
    return null;
  }
}

/** Remember a menu choice: from then on it wins over the device language. */
export function rememberLocale(locale: Locale, storage: LocaleStorage | null = browserStorage()): void {
  try {
    storage?.setItem(LOCALE_KEY, locale);
  } catch {
    // storage full or disabled: the choice still applies for this visit
  }
}

/** The device's preferred languages, most preferred first. */
export function deviceLanguages(nav: LanguageSource | undefined = browserNavigator()): string[] {
  if (nav === undefined) return [];
  if (nav.languages !== undefined && nav.languages.length > 0) return [...nav.languages];
  return nav.language !== undefined && nav.language !== "" ? [nav.language] : [];
}

/** Startup locale: the player's earlier menu choice, else the device language, else English. */
export function initialLocale(
  storage: LocaleStorage | null = browserStorage(),
  nav: LanguageSource | undefined = browserNavigator(),
): Locale {
  return storedLocale(storage) ?? detectLocale(deviceLanguages(nav));
}

// UI locale only — the Wikipedia language a player races in is a separate,
// per-game parameter (passed to the API), decoupled from this (PRD §6.1).
void i18next.use(initReactI18next).init({
  resources,
  lng: initialLocale(),
  fallbackLng: DEFAULT_LOCALE,
  supportedLngs: [...SUPPORTED_LOCALES],
  interpolation: { escapeValue: false },
});

// Keep <html lang> in step with the UI language, so screen readers, hyphenation
// and fonts follow it (it also gives kanji Japanese rather than Chinese shapes).
function syncDocumentLanguage(language: string): void {
  if (typeof document !== "undefined") document.documentElement.lang = language;
}
syncDocumentLanguage(i18next.language);
i18next.on("languageChanged", syncDocumentLanguage);

export default i18next;
