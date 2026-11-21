import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import "../styles/wiki-article.css";
import type { Article } from "./types";
import { normalizeWikiHref } from "./wiki-links";

export interface ReaderProps {
  article: Article;
  targetTitle: string;
  steps: number;
  elapsedMs: number;
  /**
   * Called when a legal in-snapshot link is clicked, with the canonical title
   * (for navigation) and the link's visible text (the display-variant title,
   * used for the path so e.g. Traditional Chinese stays Traditional).
   */
  onNavigate: (title: string, displayTitle: string) => void;
  /** Show a loading bar while the next article is being fetched. */
  loading?: boolean;
  /**
   * Your past-best run replaying alongside you: `stepIndex` is where that run
   * was at this moment, `bestSteps` its final total. Null when there's no ghost.
   */
  ghost?: { stepIndex: number; bestSteps: number } | null;
  /** Give up the current game (shown as a button in the sticky header). */
  onGiveUp?: () => void;
  /** Warm a legal link (prefetch) — called for the first few on render and on hover. */
  onPrefetch?: (title: string) => void;
}

/** How many of a page's legal links to prefetch eagerly on render. */
const EAGER_PREFETCH = 12;

function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function Reader({
  article,
  targetTitle,
  steps,
  elapsedMs,
  onNavigate,
  loading = false,
  ghost = null,
  onGiveUp,
  onPrefetch,
}: ReaderProps) {
  const { t } = useTranslation();
  const legalLinks = useMemo(() => new Set(article.links), [article.links]);
  const articleRef = useRef<HTMLElement>(null);
  // Give-up needs a second click to confirm, so a stray tap doesn't end the game.
  const [confirmGiveUp, setConfirmGiveUp] = useState(false);

  // Tag only legal (in-snapshot) links so just those render as blue clickable
  // links; the rest of the article text stays plain, like following real links.
  useEffect(() => {
    const root = articleRef.current;
    if (root === null) return;
    let eager = 0;
    for (const anchor of Array.from(root.querySelectorAll("a"))) {
      const href = anchor.getAttribute("href");
      const title = href === null ? null : normalizeWikiHref(href);
      if (title !== null && legalLinks.has(title)) {
        anchor.classList.add("wiki-link");
        // Warm the first few legal links eagerly; the rest warm on hover.
        if (onPrefetch !== undefined && eager < EAGER_PREFETCH) {
          onPrefetch(title);
          eager += 1;
        }
      } else {
        anchor.classList.remove("wiki-link");
      }
    }
  }, [article.html, legalLinks, onPrefetch]);

  // Jump back to the top when the article changes, so a link clicked far down
  // the page visibly lands on the new article (not mid-scroll).
  useEffect(() => {
    try {
      window.scrollTo(0, 0);
    } catch {
      // jsdom / no window
    }
  }, [article.pageId]);

  function handleClick(event: MouseEvent<HTMLElement>) {
    const anchor = (event.target as HTMLElement).closest("a");
    if (anchor === null) return;

    // Never perform real browser navigation inside the game.
    event.preventDefault();

    const href = anchor.getAttribute("href");
    if (href === null) return;

    const title = normalizeWikiHref(href);
    if (title !== null && legalLinks.has(title)) {
      const display = (anchor.textContent ?? "").trim();
      onNavigate(title, display === "" ? title : display);
    }
    // Otherwise the link is external / namespaced / not in the snapshot — blocked.
  }

  // Hovering a legal link warms it (prefetch) so the click is near-instant.
  function handleMouseOver(event: MouseEvent<HTMLElement>) {
    if (onPrefetch === undefined) return;
    const anchor = (event.target as HTMLElement).closest("a");
    if (anchor === null) return;
    const href = anchor.getAttribute("href");
    const title = href === null ? null : normalizeWikiHref(href);
    if (title !== null && legalLinks.has(title)) onPrefetch(title);
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <div className="sticky top-0 z-10 mb-4 bg-white/95 backdrop-blur">
        <header className="flex items-center justify-between gap-2 border-b border-gray-300 py-2 text-sm">
          <span data-testid="reader-steps">
            {t("play.steps")} <strong>{steps}</strong>
          </span>
          <span data-testid="reader-target" className="truncate">
            {t("play.target")}: <strong>{targetTitle}</strong>
          </span>
          <span className="flex shrink-0 items-center gap-3">
            <span data-testid="reader-timer" className="tabular-nums">
              {formatElapsed(elapsedMs)}
            </span>
            {onGiveUp !== undefined && (
              <button
                type="button"
                data-testid="reader-giveup"
                onClick={() => (confirmGiveUp ? onGiveUp() : setConfirmGiveUp(true))}
                onBlur={() => setConfirmGiveUp(false)}
                className={`rounded px-2 py-0.5 text-xs ${
                  confirmGiveUp
                    ? "bg-red-600 text-white"
                    : "text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                }`}
              >
                {confirmGiveUp ? t("play.giveUpConfirm") : t("play.giveUp")}
              </button>
            )}
          </span>
        </header>
        {ghost !== null && (
          <div
            data-testid="reader-ghost"
            className="flex items-center justify-between py-1 text-xs text-gray-500"
          >
            <span>
              👻 {t("play.ghost")}: <strong className="tabular-nums">{ghost.stepIndex}</strong> /{" "}
              {ghost.bestSteps}
            </span>
            <span
              className={
                steps >= ghost.stepIndex ? "font-medium text-green-600" : "text-amber-600"
              }
            >
              {steps >= ghost.stepIndex ? t("play.ghostAhead") : t("play.ghostBehind")}
            </span>
          </div>
        )}
        <div className="h-[3px]">{loading && <div className="wiki-loading" />}</div>
      </div>

      <h1 className="wiki-title">{article.title}</h1>

      {/* article.html is sanitized server-side (@wikirace/wikipedia). */}
      <article
        ref={articleRef}
        data-testid="reader-article"
        className="wiki-article"
        onClick={handleClick}
        onMouseOver={handleMouseOver}
        dangerouslySetInnerHTML={{ __html: article.html }}
      />

      {/* CC BY-SA attribution + source link (license compliance). */}
      <footer
        data-testid="reader-attribution"
        className="mt-10 border-t border-gray-200 pt-3 text-xs text-gray-500"
      >
        {t("attribution.prefix")}{" "}
        <a
          href={`https://${article.language}.wikipedia.org/wiki/${encodeURIComponent(
            article.title.replace(/ /g, "_"),
          )}`}
          target="_blank"
          rel="noreferrer noopener"
          className="text-blue-700 underline"
        >
          {article.title}
        </a>{" "}
        ·{" "}
        <a
          href="https://creativecommons.org/licenses/by-sa/4.0/"
          target="_blank"
          rel="noreferrer noopener"
          className="text-blue-700 underline"
        >
          CC BY-SA 4.0
        </a>
      </footer>
    </div>
  );
}
