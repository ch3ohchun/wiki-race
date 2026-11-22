import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SeaLoadingLine } from "../components/SeaScene";
import "../styles/wiki-article.css";
import type { Article } from "./types";
import { type BlockedReason, blockedReason, normalizeWikiHref } from "./wiki-links";

export interface ReaderProps {
  article: Article;
  targetTitle: string;
  steps: number;
  elapsedMs: number;
  /**
   * Called when a legal in-snapshot link is clicked, with the canonical title the
   * link leads to. (Not its visible text: a link reading "Politics" can lead to
   * another article, so pages record the article they actually reach.)
   */
  onNavigate: (title: string) => void;
  /** Sail the little ship along the line under the header while the next article loads. */
  loading?: boolean;
  /**
   * Your past-best run replaying alongside you: `stepIndex` is where that run
   * was at this moment, `bestSteps` its final total. Null when there's no ghost.
   */
  ghost?: { stepIndex: number; bestSteps: number } | null;
  /** Give up the current game (shown as a button in the sticky header). */
  onGiveUp?: () => void;
  /**
   * Warm a legal link (prefetch): the first few on render, links that stay in
   * view while the player reads, and — `urgent` — any link they hover.
   */
  onPrefetch?: (title: string, urgent?: boolean) => void;
  /**
   * A short message to show the player (e.g. why their click didn't move them).
   * A new `id` shows it again even when the text is the same.
   */
  notice?: Notice | null;
  /** The game's time limit; the time left is shown once it gets close. */
  limitMs?: number;
}

export interface Notice {
  text: string;
  id: number;
}

/** How long a notice stays on screen. */
const NOTICE_MS = 5000;
/** Show the time left once this little remains. */
const TIME_WARNING_MS = 5 * 60_000;

/** How many of a page's legal links to prefetch eagerly on render. */
const EAGER_PREFETCH = 4;
/**
 * Links the player is looking at get warmed once they've been on screen this
 * long (scrolling past doesn't count). This is what makes taps fast on phones,
 * which have no hover.
 */
const VIEWPORT_DWELL_MS = 500;
/** Cap on in-view prefetches per article, so a long scroll can't fan out unbounded. */
const VIEWPORT_PREFETCH_BUDGET = 16;

function legalTitleOf(anchor: Element, legalLinks: Set<string>): string | null {
  const href = anchor.getAttribute("href");
  const title = href === null ? null : normalizeWikiHref(href);
  return title !== null && legalLinks.has(title) ? title : null;
}

function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/** A page on the article's Wikipedia: its source, or an image's file page. */
function wikiPageUrl(language: string, title: string): string {
  return `https://${language}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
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
  notice = null,
  limitMs,
}: ReaderProps) {
  const { t } = useTranslation();
  // The message on screen: the parent's notice, or why a clicked link is blocked.
  const [shown, setShown] = useState<Notice | null>(null);
  useEffect(() => {
    if (notice !== null) setShown(notice);
  }, [notice]);
  useEffect(() => {
    if (shown === null) return;
    const id = setTimeout(() => setShown(null), NOTICE_MS);
    return () => clearTimeout(id);
  }, [shown]);
  const blockedText: Record<BlockedReason, string> = {
    missing: t("play.link.missing"),
    external: t("play.link.external"),
    notArticle: t("play.link.notArticle"),
  };
  const timeLeftMs = limitMs === undefined ? null : Math.max(0, limitMs - elapsedMs);
  const legalLinks = useMemo(() => new Set(article.links), [article.links]);
  const hasImages = useMemo(() => article.html.includes("<img"), [article.html]);
  const articleRef = useRef<HTMLElement>(null);
  // Give-up needs a second click to confirm, so a stray tap doesn't end the game.
  const [confirmGiveUp, setConfirmGiveUp] = useState(false);

  // Tag only legal (in-snapshot) links so just those render as blue clickable
  // links; the rest of the article text stays plain, like following real links.
  useEffect(() => {
    const root = articleRef.current;
    if (root === null) return;
    const warmed = new Set<string>();
    const watch: Element[] = [];
    for (const anchor of Array.from(root.querySelectorAll("a"))) {
      const title = legalTitleOf(anchor, legalLinks);
      if (title === null) {
        anchor.classList.remove("wiki-link");
        continue;
      }
      anchor.classList.add("wiki-link");
      if (onPrefetch === undefined || warmed.has(title)) continue;
      // Warm the first few distinct legal links now; the rest when seen or hovered.
      if (warmed.size < EAGER_PREFETCH) {
        warmed.add(title);
        onPrefetch(title);
      } else {
        watch.push(anchor);
      }
    }

    if (onPrefetch === undefined || watch.length === 0 || typeof IntersectionObserver === "undefined") {
      return;
    }
    let budget = VIEWPORT_PREFETCH_BUDGET;
    const timers = new Map<Element, ReturnType<typeof setTimeout>>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const el = entry.target;
        if (!entry.isIntersecting) {
          const pending = timers.get(el);
          if (pending !== undefined) clearTimeout(pending);
          timers.delete(el);
          continue;
        }
        if (timers.has(el)) continue;
        timers.set(
          el,
          setTimeout(() => {
            timers.delete(el);
            observer.unobserve(el);
            const title = legalTitleOf(el, legalLinks);
            if (budget <= 0 || title === null || warmed.has(title)) return;
            warmed.add(title);
            budget -= 1;
            onPrefetch(title);
            if (budget <= 0) observer.disconnect();
          }, VIEWPORT_DWELL_MS),
        );
      }
    });
    for (const anchor of watch) observer.observe(anchor);
    return () => {
      observer.disconnect();
      for (const pending of timers.values()) clearTimeout(pending);
    };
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
      setShown(null);
      onNavigate(title);
      return;
    }
    // An image opens its file page (author and license) in a new tab: not a move.
    if (title !== null && anchor.querySelector("img") !== null) {
      setShown(null);
      window.open(wikiPageUrl(article.language, title), "_blank", "noopener,noreferrer");
      return;
    }
    // Not a legal move (red link, external, file, category…): say why, instead
    // of leaving the player wondering why nothing happened.
    const reason = blockedReason(href, anchor.getAttribute("class") ?? "");
    if (reason !== null) setShown({ text: blockedText[reason], id: Date.now() });
  }

  // Hovering a legal link warms it first (urgent) so the click is near-instant.
  function handleMouseOver(event: MouseEvent<HTMLElement>) {
    if (onPrefetch === undefined) return;
    const anchor = (event.target as HTMLElement).closest("a");
    if (anchor === null) return;
    const title = legalTitleOf(anchor, legalLinks);
    if (title !== null) onPrefetch(title, true);
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <div className="sticky top-0 z-10 mb-4 bg-white/95 backdrop-blur">
        <header className="flex items-center justify-between gap-2 py-2 text-sm">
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
            {timeLeftMs !== null && timeLeftMs <= TIME_WARNING_MS && (
              <span data-testid="reader-time-left" className="tabular-nums font-medium text-red-600">
                {t("play.timeLeft", { time: formatElapsed(timeLeftMs) })}
              </span>
            )}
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
        <SeaLoadingLine loading={loading} />
        {/* A live region that is always mounted, so screen readers announce it. */}
        <div role="status" aria-live="polite">
          {shown !== null && (
            <div
              key={shown.id}
              data-testid="reader-notice"
              className="my-1 rounded border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm text-amber-900"
            >
              {shown.text}
            </div>
          )}
        </div>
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

      {/* CC BY-SA: credit the source (its history lists the authors), name the
          license and say it was changed. Images are credited on their file
          pages, which a tap on an image opens. */}
      <footer
        data-testid="reader-attribution"
        className="mt-10 border-t border-gray-200 pt-3 text-xs text-gray-500"
      >
        {t("attribution.prefix")}{" "}
        <a
          href={wikiPageUrl(article.language, article.title)}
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
        </a>{" "}
        · {t("attribution.modified")}
        {hasImages && <p className="mt-1">{t("attribution.images")}</p>}
      </footer>
    </div>
  );
}
