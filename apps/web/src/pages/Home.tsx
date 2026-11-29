import { LOCALE_NAMES, SUPPORTED_LOCALES, WIKI_LANGUAGE_FOR_LOCALE, isLocale } from "@wikirace/i18n";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { HowToPlayButton } from "../components/HowToPlay";
import { CLEAR_SEA, HomeBand } from "../components/SeaScene";
import { rememberLocale } from "../i18n";
import { getPlayerName, setPlayerName } from "../lib/player";

// Quick Match is off the menu for now: players couldn't connect to it. Its page
// (QuickMatch.tsx) and the server's matchmaking stay, so it can come back.
// Politics ("眾潮所向") is off the menu too, in every language, by the owner's
// choice. Its page (Play mode="politics") and the server's endpoints stay, so it
// can come back: route /politics to it again (main.tsx) and re-add it here.
// Custom Daily ("每日客製") is intentionally NOT listed: it's an unlisted mode
// reached only via the owner's secret link (/custom?key=…), so it's off the menu.
const MODE_KEYS = ["daily", "solo"] as const;

const MODE_ROUTES: Record<(typeof MODE_KEYS)[number], string> = {
  daily: "/daily",
  solo: "/solo",
};

/** Form fields on the paper sky: cream, edged with the share card's gold hairline. */
const FIELD = "rounded-md border border-[#C9B27C] bg-[#FBF4E4] text-[#3B2A1A]";

/**
 * The title and settings in the sky, the ship crossing the horizon, and the
 * modes as cards afloat on the sea below — the same picture as the result screen.
 */
export function Home() {
  const { t, i18n } = useTranslation();
  const wiki = WIKI_LANGUAGE_FOR_LOCALE[i18n.language] ?? "en";
  const [name, setName] = useState(getPlayerName());

  return (
    <main className="sea-scene flex min-h-dvh flex-col text-[#3B2A1A]" style={{ background: CLEAR_SEA.sky }}>
      <section className="mx-auto w-full max-w-2xl px-4 pt-3 pb-3 sm:pt-8">
        {/* The top bar (how to play, language) sits above the title on phones,
            where the two don't fit side by side, and beside it from tablets up. */}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <h1 className="sea-wordmark text-4xl font-bold">{t("home.title")}</h1>
          <nav className="flex flex-wrap items-center justify-end gap-2">
            <HowToPlayButton />
            {/* One choice sets both the interface language and the Wikipedia content
                language. Defaults to the device language; a pick here is remembered. */}
            <label className="flex items-center gap-1.5 text-sm">
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="h-4 w-4 shrink-0 text-[#6B4A2B]"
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
                // Sized to the chosen language where browsers can (not the longest
                // name in the list), so the top bar fits on one line on small phones.
                className={`min-h-11 py-1 pr-7 pl-2 text-sm [field-sizing:content] sm:min-h-9 ${FIELD}`}
              >
                {SUPPORTED_LOCALES.map((locale) => (
                  <option key={locale} value={locale} lang={locale}>
                    {LOCALE_NAMES[locale]}
                  </option>
                ))}
              </select>
            </label>
          </nav>
        </div>
        <p className="mt-2 text-[#4A3520]">{t("home.subtitle")}</p>

        <label className="mt-4 flex items-center gap-2 text-sm text-[#4A3520]">
          {t("home.nameLabel")}:
          <input
            type="text"
            value={name}
            maxLength={24}
            onChange={(e) => {
              setName(e.target.value);
              setPlayerName(e.target.value);
            }}
            aria-describedby="player-name-hint"
            className={`px-2 py-1 ${FIELD}`}
          />
        </label>
        {/* No accounts: the name stays in this browser, and goes with your results. */}
        <p id="player-name-hint" className="mt-1 text-xs text-[#6B4A2B]">
          {t("home.nameHint")}
        </p>
      </section>

      <HomeBand />

      <section className="flex-1 text-[#FBF4E4]" style={{ background: CLEAR_SEA.deep }}>
        <div className="mx-auto max-w-2xl px-4 pt-3 pb-10">
          <ul className="grid gap-4 sm:grid-cols-2">
            {MODE_KEYS.map((key) => (
              <li key={key}>
                <Link
                  to={`${MODE_ROUTES[key]}?wiki=${wiki}`}
                  className="block rounded-xl border border-[#C9B27C] bg-[#FBF4E4] p-5 text-[#3B2A1A] shadow-[0_8px_20px_rgba(15,38,46,0.35)] transition hover:-translate-y-0.5 hover:shadow-[0_12px_28px_rgba(15,38,46,0.45)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#F6CF5A]"
                >
                  <span className="text-lg font-semibold">{t(`modes.${key}.title`)}</span>
                  <span className="mt-1 block text-sm text-[#6B4A2B]">{t(`modes.${key}.description`)}</span>
                </Link>
              </li>
            ))}
          </ul>

          <section className="mt-8 text-sm">
            <h2 className="mb-1 font-semibold">{t("home.howtoTitle")}</h2>
            <p className="leading-relaxed opacity-90">{t("home.howto")}</p>
            <HowToPlayButton tone="link" label={t("guide.watch")} />
          </section>

          <p className="mt-6 text-xs leading-relaxed opacity-75">
            {t("disclaimer")}{" "}
            <a href="/third-party-licenses.txt" className="underline">
              {t("home.licenses")}
            </a>
          </p>
        </div>
      </section>
    </main>
  );
}
