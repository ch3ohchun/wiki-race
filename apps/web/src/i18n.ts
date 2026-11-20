import { DEFAULT_LOCALE, SUPPORTED_LOCALES, resources } from "@wikirace/i18n";
import i18next from "i18next";
import { initReactI18next } from "react-i18next";

// UI locale only — the Wikipedia language a player races in is a separate,
// per-game parameter (passed to the API), decoupled from this (PRD §6.1).
void i18next.use(initReactI18next).init({
  resources,
  lng: DEFAULT_LOCALE,
  fallbackLng: DEFAULT_LOCALE,
  supportedLngs: [...SUPPORTED_LOCALES],
  interpolation: { escapeValue: false },
});

export default i18next;
