import { type ShareCardData, formatElapsed } from "@wikirace/ui";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import {
  ApiError,
  type LiveMode,
  type StartResult,
  ensureSession as apiEnsureSession,
  getArticle as apiGetArticle,
  navigate as apiNavigate,
  startMatch as apiStartMatch,
} from "../api/client";
import { Reader } from "../game/Reader";
import type { Article } from "../game/types";
import { shareResultCard } from "../share/card-image";

export interface PlayDeps {
  ensureSession: typeof apiEnsureSession;
  startMatch: typeof apiStartMatch;
  getArticle: typeof apiGetArticle;
  navigate: typeof apiNavigate;
  share: typeof shareResultCard;
}

const defaultDeps: PlayDeps = {
  ensureSession: apiEnsureSession,
  startMatch: apiStartMatch,
  getArticle: apiGetArticle,
  navigate: apiNavigate,
  share: shareResultCard,
};

type Phase = "loading" | "playing" | "finished" | "error";

export function Play({ mode, deps = defaultDeps }: { mode: LiveMode; deps?: PlayDeps }) {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  // The Wikipedia content language (?wiki=en|zh), independent of the UI locale.
  const wikiLanguage = searchParams.get("wiki") ?? "en";
  const [phase, setPhase] = useState<Phase>("loading");
  const [match, setMatch] = useState<StartResult | null>(null);
  const [article, setArticle] = useState<Article | null>(null);
  const [targetTitle, setTargetTitle] = useState("");
  const [steps, setSteps] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [errorCode, setErrorCode] = useState("");
  const [navigating, setNavigating] = useState(false);
  const startedAt = useRef(0);

  useEffect(() => {
    let cancelled = false;
    setPhase("loading");
    void (async () => {
      try {
        await deps.ensureSession();
        const started = await deps.startMatch(mode, wikiLanguage);
        const first = await deps.getArticle(started.wikiLanguage, started.startPageId);
        const target =
          started.targetTitle ??
          (await deps.getArticle(started.wikiLanguage, started.targetPageId)).title;
        if (cancelled) return;
        setMatch(started);
        setArticle(first);
        setTargetTitle(target);
        setSteps(0);
        startedAt.current = Date.now();
        setElapsedMs(0);
        setPhase("playing");
      } catch (err) {
        if (cancelled) return;
        setErrorCode(err instanceof ApiError ? err.code : "error");
        setPhase("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, wikiLanguage, deps]);

  useEffect(() => {
    if (phase !== "playing") return;
    const id = setInterval(() => setElapsedMs(Date.now() - startedAt.current), 250);
    return () => clearInterval(id);
  }, [phase]);

  const onNavigate = useCallback(
    async (title: string) => {
      if (match === null || article === null || navigating) return;
      setNavigating(true);
      try {
        const ack = await deps.navigate(match.roomId, {
          fromPageId: article.pageId,
          toTitle: title,
          language: match.wikiLanguage,
        });
        if (ack.type !== "NAVIGATION_ACK" || ack.payload.currentPageId === undefined) {
          return; // illegal/blocked move — Reader already gates, so this is rare
        }
        setSteps(ack.payload.steps ?? steps);
        const current = ack.payload.currentPageId;
        if (current === match.targetPageId) {
          setElapsedMs(Date.now() - startedAt.current);
          setPhase("finished");
          return;
        }
        // Use the article bundled with the ACK when present (one fewer round-trip).
        const next = ack.article ?? (await deps.getArticle(match.wikiLanguage, current));
        setArticle(next);
      } finally {
        setNavigating(false);
      }
    },
    [match, article, steps, deps, navigating],
  );

  const onShare = useCallback(() => {
    if (match === null) return;
    const data: ShareCardData = {
      brand: "WikiRace",
      challengeNumber: mode,
      startTitle: match.startTitle ?? String(match.startPageId),
      targetTitle,
      nickname: null,
      steps,
      elapsedMs,
      percentile: null,
      challengeUrl: typeof location === "undefined" ? "" : location.origin,
    };
    void deps.share(data, "square", { title: "WikiRace", text: `${steps} steps` });
  }, [match, targetTitle, steps, elapsedMs, mode, deps]);

  if (phase === "loading") {
    return <Centered>{t("play.loading")}</Centered>;
  }

  if (phase === "error") {
    return (
      <Centered>
        <p className="mb-4">{t("play.error")}</p>
        <Link className="text-blue-600 underline" to="/">
          {t("play.home")}
        </Link>
        <p className="mt-2 text-xs text-gray-400">{errorCode}</p>
      </Centered>
    );
  }

  if (phase === "finished") {
    return (
      <Centered>
        <h2 className="mb-2 text-2xl font-bold">{t("play.finished")}</h2>
        <p className="mb-6 text-lg">
          {t("play.result", { steps, time: formatElapsed(elapsedMs) })}
        </p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onShare}
            className="rounded-lg bg-gray-900 px-4 py-2 text-white"
          >
            {t("play.share")}
          </button>
          <Link
            to={`/${mode}?wiki=${wikiLanguage}`}
            reloadDocument
            className="rounded-lg border border-gray-300 px-4 py-2"
          >
            {t("play.again")}
          </Link>
          <Link to="/" className="rounded-lg border border-gray-300 px-4 py-2">
            {t("play.home")}
          </Link>
        </div>
      </Centered>
    );
  }

  // playing
  return (
    <div>
      <div className="px-4 pt-3">
        <Link to="/" className="text-sm text-gray-500 hover:underline">
          {t("play.back")}
        </Link>
      </div>
      {article !== null && (
        <Reader
          article={article}
          targetTitle={targetTitle}
          steps={steps}
          elapsedMs={elapsedMs}
          onNavigate={onNavigate}
          loading={navigating}
        />
      )}
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-2xl flex-col items-center justify-center px-4 py-12 text-center">
      {children}
    </main>
  );
}
