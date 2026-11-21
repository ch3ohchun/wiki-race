import { type ShareCardData, stepTitleTier } from "@wikirace/ui";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import {
  ApiError,
  type LiveMode,
  type StartResult,
  ensureSession as apiEnsureSession,
  getArticle as apiGetArticle,
  getPercentile as apiGetPercentile,
  navigate as apiNavigate,
  startMatch as apiStartMatch,
} from "../api/client";
import { type GhostStep, createGhostReplay } from "../game/ghost";
import { cancelQueued, getPrefetched, prefetch } from "../game/prefetch";
import { withRetry } from "../lib/retry";
import { Reader } from "../game/Reader";
import type { Article } from "../game/types";
import { type GhostRun, getGhostRun, ghostKey, saveGhostRun } from "../lib/ghost-store";
import { type BestRecord, getChosenName, updateBest } from "../lib/player";
import { cardLabels } from "../share/card-labels";
import { ResultScreen } from "./ResultScreen";

export interface PlayDeps {
  ensureSession: typeof apiEnsureSession;
  startMatch: typeof apiStartMatch;
  getArticle: typeof apiGetArticle;
  navigate: typeof apiNavigate;
  getPercentile: typeof apiGetPercentile;
}

const defaultDeps: PlayDeps = {
  ensureSession: apiEnsureSession,
  startMatch: apiStartMatch,
  getArticle: apiGetArticle,
  navigate: apiNavigate,
  getPercentile: apiGetPercentile,
};

type Phase = "loading" | "playing" | "finished" | "gaveup" | "error";

export function Play({ mode, deps = defaultDeps }: { mode: LiveMode; deps?: PlayDeps }) {
  const { t, i18n } = useTranslation();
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
  const [finalPath, setFinalPath] = useState<string[]>([]);
  const [bestResult, setBestResult] = useState<BestRecord | null>(null);
  const [newBest, setNewBest] = useState(false);
  const [percentile, setPercentile] = useState<number | null>(null);
  const [ghost, setGhost] = useState<GhostRun | null>(null);
  const [ghostStep, setGhostStep] = useState(0);
  const startedAt = useRef(0);
  const path = useRef<string[]>([]);
  // The current run's timeline (toPageId + ms-since-start), saved as your ghost.
  const timeline = useRef<GhostStep[]>([]);
  const ghostStorageKey = useRef<string>("");

  useEffect(() => {
    let cancelled = false;
    setPhase("loading");
    void (async () => {
      try {
        await deps.ensureSession();
        const started = await deps.startMatch(mode, wikiLanguage);
        // The server bundles the start article (and the target's title), so a
        // game normally starts after this one request; fall back to fetching.
        const [first, target] = await Promise.all([
          started.startArticle ??
            withRetry(() => deps.getArticle(started.wikiLanguage, started.startPageId)),
          started.targetTitle ??
            withRetry(() => deps.getArticle(started.wikiLanguage, started.targetPageId)).then(
              (a) => a.title,
            ),
        ]);
        if (cancelled) return;
        setMatch(started);
        setArticle(first);
        setTargetTitle(target);
        setSteps(0);
        path.current = [first.title];
        timeline.current = [];
        ghostStorageKey.current = ghostKey(
          mode,
          started.wikiLanguage,
          started.startPageId,
          started.targetPageId,
        );
        setGhost(getGhostRun(ghostStorageKey.current));
        setGhostStep(0);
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

  // Replay your best run as a "ghost", on its original timeline, so you can
  // race your past self (most useful on the Daily's fixed route).
  useEffect(() => {
    if (phase !== "playing" || ghost === null || match === null) return;
    const replay = createGhostReplay(
      ghost.path,
      match.startPageId,
      match.targetPageId,
      (state) => setGhostStep(state.stepIndex),
    );
    return () => replay.stop();
  }, [phase, ghost, match]);

  const onNavigate = useCallback(
    async (title: string, displayTitle: string) => {
      if (match === null || article === null || navigating) return;
      setNavigating(true);
      // Leaving this page: its not-yet-started prefetches are no longer useful and
      // must not delay the next page's.
      cancelQueued();
      // Optimistic render: if we prefetched this link, show it immediately while
      // the server confirms the move — the click feels instant.
      const previous = article;
      const pre = getPrefetched(match.wikiLanguage, title);
      if (pre !== null) setArticle(pre);

      // One actionId per click. If the request fails without an answer (dropped
      // connection, timeout, an HTML error page) the move may or may not have been
      // recorded, so it is retried with the SAME id: the server applies an action
      // once and answers a repeat with the current state — never a double step,
      // and never a client left on a page the server doesn't think it's on.
      const move = {
        fromPageId: article.pageId,
        toTitle: title,
        language: match.wikiLanguage,
        actionId: crypto.randomUUID(),
      };
      let ack: Awaited<ReturnType<PlayDeps["navigate"]>>;
      try {
        ack = await withRetry(() => deps.navigate(match.roomId, move), 4, 500);
      } catch {
        // Still no answer after the retries: most likely offline. Undo the
        // optimistic render so the board shows the server's last known page.
        if (pre !== null) setArticle(previous);
        setNavigating(false);
        return;
      }

      if (ack.type !== "NAVIGATION_ACK" || ack.payload.currentPageId === undefined) {
        if (pre !== null) setArticle(previous); // move rejected — undo optimistic render
        setNavigating(false);
        return; // illegal/blocked move — Reader already gates, so this is rare
      }
      setSteps(ack.payload.steps ?? steps);
      const current = ack.payload.currentPageId;
      // Record the page reached using the link's visible (display-variant) text.
      path.current = [...path.current, displayTitle];
      timeline.current = [
        ...timeline.current,
        { toPageId: current, relativeMs: Date.now() - startedAt.current },
      ];
      if (current === match.targetPageId) {
        const elapsed = Date.now() - startedAt.current;
        const finalSteps = ack.payload.steps ?? steps;
        setElapsedMs(elapsed);
        setFinalPath([...path.current]);
        // Save this run as your ghost if it beats your previous best route.
        saveGhostRun(ghostStorageKey.current, { steps: finalSteps, path: timeline.current });
        const { best, isNewBest } = updateBest(mode, finalSteps, elapsed);
        setBestResult(best);
        setNewBest(isNewBest);
        setPhase("finished");
        setNavigating(false);
        // "Beat X% of players" — only where there's a shared pool (politics/daily).
        if (mode === "politics" || mode === "daily") {
          void deps
            .getPercentile(mode, match.wikiLanguage, finalSteps)
            .then((p) => setPercentile(p));
        }
        return;
      }

      // The move is committed server-side. Prefer the prefetched article (already
      // shown), else the ACK's bundled one, else fetch it (retrying, since staying
      // on the old page would desync every later move).
      try {
        const next =
          pre !== null && pre.pageId === current
            ? pre
            : (ack.article ?? (await withRetry(() => deps.getArticle(match.wikiLanguage, current))));
        setArticle(next);
      } catch {
        setErrorCode("article_failed");
        setPhase("error");
      } finally {
        setNavigating(false);
      }
    },
    [match, article, steps, deps, navigating, mode],
  );

  const onPrefetch = useCallback(
    (title: string, urgent?: boolean) => {
      const lang = match?.wikiLanguage;
      if (lang !== undefined) prefetch(lang, title, undefined, { urgent: urgent === true });
    },
    [match],
  );

  const onGiveUp = useCallback(() => {
    if (phase !== "playing") return;
    setElapsedMs(Date.now() - startedAt.current);
    setFinalPath([...path.current]);
    setPhase("gaveup");
  }, [phase]);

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

  if (phase === "gaveup") {
    const shareData: ShareCardData = {
      brand: "WikiRace",
      challengeNumber: t(`modes.${mode}.title`),
      startTitle: match?.startTitle ?? finalPath[0] ?? "",
      targetTitle,
      nickname: getChosenName(),
      steps,
      elapsedMs,
      percentile: null,
      challengeUrl: typeof location === "undefined" ? "" : location.origin,
      path: finalPath,
      reached: false,
      // Everyone races the same Daily route: the card must not give it away.
      hideMiddleStops: mode === "daily",
      labels: cardLabels(t),
      locale: i18n.language,
    };
    return (
      <ResultScreen
        heading={t("play.gaveUpTitle", { target: targetTitle })}
        steps={steps}
        elapsedMs={elapsedMs}
        path={finalPath}
        shareData={shareData}
      >
        <Link
          to={`/${mode}?wiki=${wikiLanguage}`}
          reloadDocument
          className="rounded-lg bg-gray-900 px-4 py-2 text-white"
        >
          {t("play.again")}
        </Link>
        <Link to="/" className="rounded-lg border border-gray-300 px-4 py-2">
          {t("play.home")}
        </Link>
      </ResultScreen>
    );
  }

  if (phase === "finished") {
    const shareData: ShareCardData = {
      brand: "WikiRace",
      challengeNumber: t(`modes.${mode}.title`),
      startTitle: match?.startTitle ?? finalPath[0] ?? "",
      targetTitle,
      nickname: getChosenName(),
      steps,
      elapsedMs,
      percentile,
      challengeUrl: typeof location === "undefined" ? "" : location.origin,
      path: finalPath,
      title: t(`titles.${stepTitleTier(steps)}`),
      // Everyone races the same Daily route: the card must not give it away.
      hideMiddleStops: mode === "daily",
      labels: cardLabels(t),
      locale: i18n.language,
    };
    return (
      <ResultScreen
        heading={t("play.finished")}
        steps={steps}
        elapsedMs={elapsedMs}
        path={finalPath}
        shareData={shareData}
        celebrate
        best={bestResult}
        isNewBest={newBest}
      >
        <Link
          to={`/${mode}?wiki=${wikiLanguage}`}
          reloadDocument
          className="rounded-lg bg-gray-900 px-4 py-2 text-white"
        >
          {t("play.again")}
        </Link>
        <Link to="/" className="rounded-lg border border-gray-300 px-4 py-2">
          {t("play.home")}
        </Link>
      </ResultScreen>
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
          ghost={ghost !== null ? { stepIndex: ghostStep, bestSteps: ghost.steps } : null}
          onGiveUp={onGiveUp}
          onPrefetch={onPrefetch}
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
