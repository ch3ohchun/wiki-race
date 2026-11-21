import { type MouseEvent, useMemo } from "react";
import "../styles/wiki-article.css";
import type { Article } from "./types";
import { normalizeWikiHref } from "./wiki-links";

export interface ReaderProps {
  article: Article;
  targetTitle: string;
  steps: number;
  elapsedMs: number;
  /** Called with the destination title when a legal in-snapshot link is clicked. */
  onNavigate: (title: string) => void;
}

function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function Reader({ article, targetTitle, steps, elapsedMs, onNavigate }: ReaderProps) {
  const legalLinks = useMemo(() => new Set(article.links), [article.links]);

  function handleClick(event: MouseEvent<HTMLElement>) {
    const anchor = (event.target as HTMLElement).closest("a");
    if (anchor === null) return;

    // Never perform real browser navigation inside the game.
    event.preventDefault();

    const href = anchor.getAttribute("href");
    if (href === null) return;

    const title = normalizeWikiHref(href);
    if (title !== null && legalLinks.has(title)) {
      onNavigate(title);
    }
    // Otherwise the link is external / namespaced / not in the snapshot — blocked.
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <header className="sticky top-0 z-10 mb-4 flex items-center justify-between border-b border-gray-300 bg-white/95 py-2 text-sm backdrop-blur">
        <span data-testid="reader-steps">
          步數 <strong>{steps}</strong>
        </span>
        <span data-testid="reader-target">
          目標：<strong>{targetTitle}</strong>
        </span>
        <span data-testid="reader-timer" className="tabular-nums">
          {formatElapsed(elapsedMs)}
        </span>
      </header>

      <h1 className="wiki-title">{article.title}</h1>

      {/* article.html is sanitized server-side (@wikirace/wikipedia). */}
      <article
        data-testid="reader-article"
        className="wiki-article"
        onClick={handleClick}
        dangerouslySetInnerHTML={{ __html: article.html }}
      />
    </div>
  );
}
