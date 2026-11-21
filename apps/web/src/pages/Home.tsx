import { SUPPORTED_LOCALES, WIKI_LANGUAGE_FOR_LOCALE } from "@wikirace/i18n";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { getPlayerName, setPlayerName } from "../lib/player";

const MODE_KEYS = ["daily", "quick", "solo", "politics"] as const;

const MODE_ROUTES: Record<(typeof MODE_KEYS)[number], string> = {
  daily: "/daily",
  quick: "/quick",
  solo: "/solo",
  politics: "/politics",
};

// One choice sets both the interface language and the Wikipedia content language.
const LOCALE_LABELS: Record<string, string> = {
  en: "English",
  "zh-TW": "繁體",
  "zh-CN": "简体",
};

export function Home() {
  const { t, i18n } = useTranslation();
  const wiki = WIKI_LANGUAGE_FOR_LOCALE[i18n.language] ?? "en";
  const [name, setName] = useState(getPlayerName());

  return (
    <main className="mx-auto max-w-2xl px-4 py-12">
      <div className="mb-2 flex items-center justify-between">
        <h1 className="text-3xl font-bold tracking-tight">{t("home.title")}</h1>
        <nav aria-label={t("home.language")} className="flex gap-2 text-sm">
          {SUPPORTED_LOCALES.map((locale) => (
            <button
              key={locale}
              type="button"
              onClick={() => void i18n.changeLanguage(locale)}
              aria-pressed={i18n.language === locale}
              className={`rounded px-2 py-1 ${
                i18n.language === locale ? "bg-gray-900 text-white" : "bg-gray-100 text-gray-700"
              }`}
            >
              {LOCALE_LABELS[locale] ?? locale}
            </button>
          ))}
        </nav>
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

      <footer className="mt-12 border-t border-gray-200 pt-4 text-xs leading-relaxed text-gray-400">
        {t("disclaimer")}
      </footer>
    </main>
  );
}
