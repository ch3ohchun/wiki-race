import { SUPPORTED_LOCALES } from "@wikirace/i18n";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

const MODE_KEYS = ["daily", "quick", "solo", "politics"] as const;

const MODE_ROUTES: Record<(typeof MODE_KEYS)[number], string> = {
  daily: "/daily",
  quick: "/quick",
  solo: "/solo",
  politics: "/politics",
};

const LOCALE_LABELS: Record<string, string> = {
  en: "EN",
  "zh-TW": "中文",
};

/** Wikipedia content language + script variant (independent of the UI locale). */
const WIKI_LANGUAGES: { code: string; label: string }[] = [
  { code: "en", label: "English" },
  { code: "zh-tw", label: "繁體" },
  { code: "zh-cn", label: "简体" },
];

export function Home() {
  const { t, i18n } = useTranslation();
  const [wiki, setWiki] = useState("en");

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

      <div className="mt-4 flex items-center gap-2 text-sm">
        <span className="text-gray-500">{t("home.wiki")}:</span>
        <nav aria-label={t("home.wiki")} className="flex gap-2">
          {WIKI_LANGUAGES.map((lang) => (
            <button
              key={lang.code}
              type="button"
              onClick={() => setWiki(lang.code)}
              aria-pressed={wiki === lang.code}
              className={`rounded px-2 py-1 ${
                wiki === lang.code ? "bg-blue-600 text-white" : "bg-gray-100 text-gray-700"
              }`}
            >
              {lang.label}
            </button>
          ))}
        </nav>
      </div>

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
