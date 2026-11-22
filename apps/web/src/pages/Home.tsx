import { LOCALE_NAMES, SUPPORTED_LOCALES, WIKI_LANGUAGE_FOR_LOCALE, isLocale } from "@wikirace/i18n";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { rememberLocale } from "../i18n";
import { getPlayerName, setPlayerName } from "../lib/player";

// Quick Match is off the menu for now: players couldn't connect to it. Its page
// (QuickMatch.tsx) and the server's matchmaking stay, so it can come back.
const MODE_KEYS = ["politics", "daily", "solo"] as const;

const MODE_ROUTES: Record<(typeof MODE_KEYS)[number], string> = {
  daily: "/daily",
  solo: "/solo",
  politics: "/politics",
};

export function Home() {
  const { t, i18n } = useTranslation();
  const wiki = WIKI_LANGUAGE_FOR_LOCALE[i18n.language] ?? "en";
  const [name, setName] = useState(getPlayerName());

  return (
    <main className="mx-auto max-w-2xl px-4 py-8">
      <p className="mb-6 rounded-md bg-amber-50 px-3 py-2 text-xs leading-relaxed text-gray-500">
        {t("disclaimer")}
      </p>
      <div className="mb-2 flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">{t("home.title")}</h1>
        {/* One choice sets both the interface language and the Wikipedia content
            language. Defaults to the device language; a pick here is remembered. */}
        <label className="flex items-center gap-1.5 text-sm text-gray-700">
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="h-4 w-4 shrink-0 text-gray-500"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
          </svg>
          <span className="sr-only">{t("home.language")}</span>
          <select
            value={i18n.language}
            onChange={(e) => {
              const locale = e.target.value;
              if (!isLocale(locale)) return;
              rememberLocale(locale);
              void i18n.changeLanguage(locale);
            }}
            className="min-h-11 rounded-md border border-gray-300 bg-white py-1 pr-7 pl-2 text-sm text-gray-900 sm:min-h-0"
          >
            {SUPPORTED_LOCALES.map((locale) => (
              <option key={locale} value={locale} lang={locale}>
                {LOCALE_NAMES[locale]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="mt-2 text-gray-600">{t("home.subtitle")}</p>

      <label className="mt-5 flex items-center gap-2 text-sm text-gray-600">
        {t("home.nameLabel")}:
        <input
          type="text"
          value={name}
          maxLength={24}
          onChange={(e) => {
            setName(e.target.value);
            setPlayerName(e.target.value);
          }}
          className="rounded border border-gray-300 px-2 py-1 text-gray-900"
        />
      </label>

      <section className="mt-5 rounded-lg bg-gray-50 p-4 text-sm text-gray-700">
        <h2 className="mb-1 font-semibold">{t("home.howtoTitle")}</h2>
        <p className="leading-relaxed">{t("home.howto")}</p>
      </section>

      <ul className="mt-8 grid gap-4 sm:grid-cols-2">
        {MODE_KEYS.map((key) => (
          <li key={key}>
            <Link
              to={`${MODE_ROUTES[key]}?wiki=${wiki}`}
              className="block rounded-xl border border-gray-200 p-5 transition hover:border-gray-400 hover:shadow-sm"
            >
              <span className="text-lg font-semibold">{t(`modes.${key}.title`)}</span>
              <span className="mt-1 block text-sm text-gray-500">{t(`modes.${key}.description`)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
