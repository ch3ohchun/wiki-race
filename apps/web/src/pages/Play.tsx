import {
  type CardFormat,
  type ShareCardBoard,
  type ShareCardData,
  formatElapsed,
  stepTitleTier,
} from "@wikirace/ui";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ApiError,
  type BoardStanding,
  type LiveMode,
  type RacePages,
  type RaceVia,
  type Standing,
  type StartResult,
  ensureSession as apiEnsureSession,
  getArticle as apiGetArticle,
  getPairStanding as apiGetPairStanding,
  getPercentile as apiGetPercentile,
  getStanding as apiGetStanding,
  navigate as apiNavigate,
  saveDisplayName as apiSaveDisplayName,
  startMatch as apiStartMatch,
} from "../api/client";
import { HowToPlayButton } from "../components/HowToPlay";
import { SeaVoyage, seaButton } from "../components/SeaScene";
import { type GhostStep, createGhostReplay } from "../game/ghost";
import { navErrorKey } from "../game/nav-errors";
import { cancelQueued, getPrefetched, prefetch } from "../game/prefetch";
import { withRetry } from "../lib/retry";
import { type Notice, Reader } from "../game/Reader";
import type { Article } from "../game/types";
import { type GhostRun, getGhostRun, ghostKey, saveGhostRun } from "../lib/ghost-store";
import { type BestRecord, getChosenName, getOwnerKey, updateBest } from "../lib/player";
import { cardLabels } from "../share/card-labels";
import { type Challenge, ResultScreen } from "./ResultScreen";

export interface PlayDeps {
  ensureSession: typeof apiEnsureSession;
  startMatch: typeof apiStartMatch;
  getArticle: typeof apiGetArticle;
  navigate: typeof apiNavigate;
  getPercentile: typeof apiGetPercentile;
  /** Where the finished game stands: the Daily's rank and top 10, Politics' same-start count. */
  getStanding?: typeof apiGetStanding;
  /** A Solo race's board: everyone who raced the same two pages (friends sent a challenge link). */
  getPairStanding?: typeof apiGetPairStanding;
  /** Send the name the player chose (kept in this browser) so the rankings can show it. */
  saveDisplayName?: typeof apiSaveDisplayName;
}

const defaultDeps: PlayDeps = {
  ensureSession: apiEnsureSession,
  startMatch: apiStartMatch,
  getArticle: apiGetArticle,
  navigate: apiNavigate,
  getPercentile: apiGetPercentile,
  getStanding: apiGetStanding,
  getPairStanding: apiGetPairStanding,
  saveDisplayName: apiSaveDisplayName,
};

/** A challenge link's race: `?from&to`, two different page ids; null if the link doesn't give one. */
export function linkedRace(from: string | null, to: string | null): RacePages | null {
  // A page id is plain decimal digits: Number() alone would accept "1e3", "0x10"
  // and " 10 ", so the string is checked before it's parsed (mirrors the server).
  const pageId = (raw: string | null): number | null => {
    if (raw === null || !/^[0-9]+$/.test(raw)) return null;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  };
  const start = pageId(from);
  const target = pageId(to);
  return start !== null && target !== null && start !== target ? { from: start, to: target } : null;
}

/** The link that sends a friend to the very race of this game. */
export function challengeUrl(origin: string, language: string, race: RacePages): string {
  return `${origin}/solo?wiki=${encodeURIComponent(language)}&from=${race.from}&to=${race.to}`;
}

/** How the Solo page chose the race (`?via`), if it says so in a way the server knows. */
function viaParam(value: string | null): RaceVia | undefined {
  return value === "dice" || value === "pick" || value === "boat" ? value : undefined;
}

/** What to say when a race won't start: which kind of trouble its link is in. */
function startErrorKey(code: string): string {
  if (code === "bad_challenge") return "play.raceError.bad";
  if (code === "race_page_missing") return "play.raceError.missing";
  if (code === "race_unavailable" || code === "challenge_unavailable") return "play.raceError.unavailable";
  return "play.error";
}

/** A Solo race's board is worth showing once someone else has raced it too. */
function withOthers(board: BoardStanding | null): BoardStanding | null {
  return board !== null && board.top.some((row) => !row.you) ? board : null;
}


type Phase = "loading" | "playing" | "finished" | "gaveup" | "timeup" | "error";

/** Fallback when a server doesn't say (older deploys used the 10-minute cap). */
const DEFAULT_LIMIT_MS = 10 * 60_000;

/** Thrown inside the navigate retry so a Wikipedia hiccup is retried, not shown. */
class UpstreamBusy extends Error {}

type Translate = ReturnType<typeof useTranslation>["t"];

/**
 * Today's top 10 for the share card, as the result screen shows it: your line
 * highlighted, or — when you placed below them — your rank beside the heading.
 * What ranks is your best run today. When the card's own run isn't that one (a
 * slower replay, a give-up), the heading says so: the card would otherwise show
 * you with two different times.
 */
function cardBoard(standing: Standing | null, t: Translate, reached: boolean): ShareCardBoard | undefined {
  // Only the dailies print a board on the card (a Solo race's board stays on the screen).
  if (standing === null || (standing.mode !== "daily" && standing.mode !== "custom")) return undefined;
  if (standing.top.length === 0) return undefined;
  const you = standing.you;
  const below = you !== null && !standing.top.some((row) => row.you) ? you : null;
  const note =
    below !== null
      ? t("play.rank", { rank: below.rank, total: standing.total })
      : t("play.boardTotal", { total: standing.total });
  const earlierRun = you !== null && !(reached && you.thisRun);
  return {
    title: t("play.boardTitle"),
    note: earlierRun ? `${note} · ${t("play.boardBestRun")}` : note,
    noteStrong: below !== null,
    rows: standing.top.map(({ rank, name, steps, elapsedMs, attempt, you }) => ({
      rank,
      name,
      steps,
      elapsedMs,
      ...(attempt !== undefined ? { attempt } : {}),
      you,
    })),
  };
}

export function Play({ mode, deps = defaultDeps }: { mode: LiveMode; deps?: PlayDeps }) {
  const { t, i18n } = useTranslation();
  const [searchParams] = useSearchParams();
  // The Wikipedia content language (?wiki=en|zh), independent of the UI locale.
  const wikiLanguage = searchParams.get("wiki") ?? "en";
  // The unlisted Custom Daily's secret key, from the /custom/<key> path; gates the
  // mode server-side and is carried into "play again" links so a replay stays in.
  const { customKey } = useParams();
  // A friend's challenge link (/solo?from&to): Solo on those two pages, not two
  // random ones. "Play again" keeps the race, so the friend can try to beat it.
  const fromParam = searchParams.get("from");
  const toParam = searchParams.get("to");
  const linkGiven = mode === "solo" && (fromParam !== null || toParam !== null);
  const race = linkGiven ? linkedRace(fromParam, toParam) : null;
  const via = mode === "solo" ? viaParam(searchParams.get("via")) : undefined;
  const replayHref =
    mode === "custom" && customKey
      ? `/custom/${encodeURIComponent(customKey)}?wiki=${wikiLanguage}`
      : race !== null
        ? challengeUrl("", wikiLanguage, race)
        : `/${mode}?wiki=${wikiLanguage}`;
  const [phase, setPhase] = useState<Phase>("loading");
  const [match, setMatch] = useState<StartResult | null>(null);
  const [article, setArticle] = useState<Article | null>(null);
  const [targetTitle, setTargetTitle] = useState("");
  const [targetSummary, setTargetSummary] = useState<string | null>(null);
  const [steps, setSteps] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [errorCode, setErrorCode] = useState("");
  const [navigating, setNavigating] = useState(false);
  const [finalPath, setFinalPath] = useState<string[]>([]);
  const [bestResult, setBestResult] = useState<BestRecord | null>(null);
  const [newBest, setNewBest] = useState(false);
  const [percentile, setPercentile] = useState<number | null>(null);
  const [standing, setStanding] = useState<Standing | null>(null);
  // A Solo race's players who reached its target (a boat docks when `boatCrew` have), once known.
  const [arrived, setArrived] = useState<number | null>(null);
  // How many a boat of this race needs to dock — from the server, not hard-coded.
  const [boatCrew, setBoatCrew] = useState<number | null>(null);
  // Whether the standing has been asked for and answered (it may answer null).
  const [standingDone, setStandingDone] = useState(false);
  const [ghost, setGhost] = useState<GhostRun | null>(null);
  const [ghostStep, setGhostStep] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [limitMs, setLimitMs] = useState(DEFAULT_LIMIT_MS);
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
        // A challenge link that doesn't name two pages can't be raced: say so
        // rather than quietly starting some other race.
        const linked = mode === "solo" ? linkedRace(fromParam, toParam) : null;
        if (mode === "solo" && (fromParam !== null || toParam !== null) && linked === null) {
          throw new ApiError(400, "bad_challenge");
        }
        await deps.ensureSession();
        // The unlisted Custom Daily is gated by the owner's ?key; other modes don't use it.
        const started =
          mode === "custom"
            ? await deps.startMatch(mode, wikiLanguage, undefined, customKey ? { key: customKey } : {})
            : linked !== null
              ? await deps.startMatch(mode, wikiLanguage, undefined, { race: linked, ...(via ? { via } : {}) })
              : await deps.startMatch(mode, wikiLanguage);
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
        setTargetSummary(started.targetSummary ?? null);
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
        setLimitMs(started.limitMs ?? DEFAULT_LIMIT_MS);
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
  }, [mode, wikiLanguage, fromParam, toParam, via, deps]);

  // The game ends when it runs out of time — the server settles it then, and
  // would reject every later click — so end it here too, and say why.
  const endTimeUp = useCallback(() => {
    setElapsedMs(Date.now() - startedAt.current);
    setFinalPath([...path.current]);
    setNavigating(false);
    setPhase("timeup");
  }, []);

  useEffect(() => {
    if (phase !== "playing") return;
    const id = setInterval(() => {
      const elapsed = Date.now() - startedAt.current;
      setElapsedMs(elapsed);
      if (elapsed >= limitMs) endTimeUp();
    }, 250);
    return () => clearInterval(id);
  }, [phase, limitMs, endTimeUp]);

  const say = useCallback((text: string) => setNotice({ text, id: Date.now() }), []);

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

  // The rankings show the name kept in this browser, if the player chose one:
  // sent once the session exists (the same session the game start waits for).
  useEffect(() => {
    const chosen = getChosenName();
    if (chosen === null) return;
    const ownerKey = getOwnerKey();
    void deps
      .ensureSession()
      .then(() =>
        ownerKey
          ? (deps.saveDisplayName ?? apiSaveDisplayName)(chosen, undefined, ownerKey)
          : (deps.saveDisplayName ?? apiSaveDisplayName)(chosen),
      )
      .catch(() => {});
  }, [deps]);

  // Once the game is over: where this run stands among runs of the same race.
  // The dailies show today's board however the game ended (a give-up or a
  // time-out too); Politics compares a finish with players from the same start.
  // Solo shows its race's board — everyone who raced these two pages, as friends
  // sent a challenge link do — however it ended, once someone else is on it.
  useEffect(() => {
    const boardAnyway = mode === "daily" || mode === "custom" || mode === "solo";
    const over = phase === "finished" || (boardAnyway && (phase === "gaveup" || phase === "timeup"));
    if (!over || match === null) return;
    let live = true;
    const asked =
      mode === "solo"
        ? (deps.getPairStanding ?? apiGetPairStanding)(match.wikiLanguage, {
            from: match.startPageId,
            to: match.targetPageId,
          }).then((board) => {
            if (live) {
              setArrived(board?.total ?? null);
              setBoatCrew(board?.needed ?? null);
            }
            return withOthers(board);
          })
        : customKey
          ? (deps.getStanding ?? apiGetStanding)(mode, match.wikiLanguage, steps, undefined, customKey)
          : (deps.getStanding ?? apiGetStanding)(mode, match.wikiLanguage, steps);
    void asked.then((s) => {
      if (!live) return;
      setStanding(s);
      setStandingDone(true);
    });
    return () => {
      live = false;
    };
  }, [phase, match, mode, steps, deps, customKey]);

  /**
   * The player reached the target with `finalSteps`: record it and show the
   * result — with the official time when the server sent it, so the result and
   * the rankings agree (this screen's clock starts a moment after the server's).
   */
  const finishGame = useCallback(
    (finalSteps: number, officialMs?: number) => {
      if (match === null) return;
      const elapsed = officialMs ?? Date.now() - startedAt.current;
      setElapsedMs(elapsed);
      setFinalPath([...path.current]);
      // Save this run as your ghost if it beats your previous best route.
      saveGhostRun(ghostStorageKey.current, { steps: finalSteps, path: timeline.current });
      const { best, isNewBest } = updateBest(mode, finalSteps, elapsed);
      setBestResult(best);
      setNewBest(isNewBest);
      setPhase("finished");
      setNavigating(false);
      // "Beat X% of players" — only where there's a shared pool (politics/daily/custom).
      if (mode === "politics" || mode === "daily" || mode === "custom") {
        const asked = customKey
          ? deps.getPercentile(mode, match.wikiLanguage, finalSteps, undefined, customKey)
          : deps.getPercentile(mode, match.wikiLanguage, finalSteps);
        void asked.then((p) => setPercentile(p));
      }
    },
    [match, mode, deps, customKey],
  );

  const onNavigate = useCallback(
    async (title: string) => {
      if (match === null || article === null || navigating) return;
      const pre = getPrefetched(match.wikiLanguage, title);
      // A link that leads back to this very article — on Wikipedia, a redirect to
      // it (another name, or one of its sections) — isn't a move. When the warmed
      // copy already shows that, say so at once; otherwise the server will.
      if (pre !== null && pre.pageId === article.pageId) {
        say(t("play.nav.samePage"));
        return;
      }
      setNavigating(true);
      // Leaving this page: its not-yet-started prefetches are no longer useful and
      // must not delay the next page's.
      cancelQueued();
      // Optimistic render: if we prefetched this link, show it immediately while
      // the server confirms the move — the click feels instant.
      const previous = article;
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
        ack = await withRetry(
          async () => {
            const result = await deps.navigate(match.roomId, move);
            // Wikipedia didn't answer while the server checked the link: nothing
            // was applied, so the same action is safe to send again.
            if (result.type === "ERROR" && result.payload.code === "UPSTREAM_ERROR") {
              throw new UpstreamBusy();
            }
            return result;
          },
          4,
          500,
        );
      } catch (err) {
        // Still no answer after the retries. Undo the optimistic render so the
        // board shows the server's last known page, and say what went wrong.
        if (pre !== null) setArticle(previous);
        setNavigating(false);
        say(t(err instanceof UpstreamBusy ? "play.nav.busy" : "play.nav.offline"));
        return;
      }

      if (ack.type !== "NAVIGATION_ACK" || ack.payload?.currentPageId === undefined) {
        if (pre !== null) setArticle(previous); // move rejected — undo optimistic render
        // A 401/429 body has no payload at all.
        const code = ack.payload?.code;
        const serverPage = ack.payload?.currentPageId;
        if (code === "NO_MATCH") {
          endTimeUp(); // the server already ended this game (its time limit)
          return;
        }
        if (
          (code === "NAV_OUT_OF_SYNC" || code === "NAV_ALREADY_FINISHED") &&
          serverPage !== undefined
        ) {
          // This screen fell behind the server (a lost response, another tab).
          // Jump to where the server has the player instead of failing forever.
          const serverSteps = ack.payload.steps ?? steps;
          setSteps(serverSteps);
          if (serverPage === match.targetPageId) {
            path.current = [...path.current, targetTitle];
            finishGame(serverSteps);
            return;
          }
          try {
            const page = await withRetry(() => deps.getArticle(match.wikiLanguage, serverPage));
            path.current = [...path.current, page.title];
            setArticle(page);
            say(t("play.nav.resynced"));
          } catch {
            setErrorCode("article_failed");
            setPhase("error");
          } finally {
            setNavigating(false);
          }
          return;
        }
        setNavigating(false);
        say(t(navErrorKey(code)));
        return;
      }
      setSteps(ack.payload.steps ?? steps);
      const current = ack.payload.currentPageId;
      timeline.current = [
        ...timeline.current,
        { toPageId: current, relativeMs: Date.now() - startedAt.current },
      ];
      // The path records the article actually reached, never the link's text:
      // a link reading "政治" can lead to 政治馬克思主義, and showing "政治"
      // there would look like the target was reached early. Record it now (the
      // game may end before the next article loads) by the best title known.
      const known = pre !== null && pre.pageId === current ? pre : (ack.article ?? null);
      const reachedTarget = current === match.targetPageId;
      path.current = [...path.current, reachedTarget ? targetTitle : (known?.title ?? title)];
      if (reachedTarget) {
        finishGame(ack.payload.steps ?? steps, ack.payload.elapsedMs);
        return;
      }

      // The move is committed server-side. Prefer the prefetched article (already
      // shown), else the ACK's bundled one, else fetch it (retrying, since staying
      // on the old page would desync every later move).
      try {
        const next = known ?? (await withRetry(() => deps.getArticle(match.wikiLanguage, current)));
        // The page's own (display-variant) title replaces the link's, e.g. 政治馬克思主義.
        path.current = [...path.current.slice(0, -1), next.title];
        setArticle(next);
      } catch {
        setErrorCode("article_failed");
        setPhase("error");
      } finally {
        setNavigating(false);
      }
    },
    [match, article, steps, deps, navigating, finishGame, endTimeUp, say, t, targetTitle],
  );

  // The page whose links are being warmed (the server only prefetches its links).
  const currentPageId = article?.pageId;
  const onPrefetch = useCallback(
    (title: string, urgent?: boolean) => {
      const lang = match?.wikiLanguage;
      if (lang !== undefined) {
        prefetch(lang, title, undefined, { urgent: urgent === true, from: currentPageId });
      }
    },
    [match, currentPageId],
  );

  // The dailies' card keeps room for today's top 10 while it loads, so it doesn't
  // change shape when the board arrives; without one it is square.
  const cardFormatFor = (board: ShareCardBoard | undefined): CardFormat =>
    (mode === "daily" || mode === "custom") && (!standingDone || board !== undefined) ? "portrait" : "square";

  const onGiveUp = useCallback(() => {
    if (phase !== "playing") return;
    setElapsedMs(Date.now() - startedAt.current);
    setFinalPath([...path.current]);
    setPhase("gaveup");
  }, [phase]);

  // "Challenge a friend": the Daily sends friends to today's Daily (the same race
  // all day, and ranked, so no replay link lets anyone practise it first); Solo
  // and Politics send this very race, raced in Solo. The Custom Daily's link is
  // its owner's to give, so it has none.
  const challengeFor = (reached: boolean): Challenge | undefined => {
    if (match === null || mode === "custom" || typeof location === "undefined") return undefined;
    const line = {
      start: match.startTitle ?? finalPath[0] ?? "",
      target: targetTitle,
      result: t("play.result", { steps, time: formatElapsed(elapsedMs) }),
    };
    if (mode === "daily") {
      return {
        url: `${location.origin}/daily?wiki=${encodeURIComponent(match.wikiLanguage)}`,
        text: t(reached ? "play.challenge.dailyDone" : "play.challenge.dailyOpen", line),
      };
    }
    return {
      url: challengeUrl(location.origin, match.wikiLanguage, { from: match.startPageId, to: match.targetPageId }),
      text: t(reached ? "play.challenge.done" : "play.challenge.open", line),
    };
  };

  if (phase === "loading") {
    return (
      <SeaVoyage mood="sail">
        <p role="status" className="text-lg tracking-wide">
          {t("play.loading")}
        </p>
      </SeaVoyage>
    );
  }

  if (phase === "error") {
    return (
      <Centered>
        <p className="mb-4">{t(startErrorKey(errorCode))}</p>
        <div className="flex flex-wrap items-center justify-center gap-4">
          {/* A Solo race that won't open: the Solo page has others (and the dice). */}
          {mode === "solo" && (
            <Link className="text-blue-600 underline" to={`/solo?wiki=${encodeURIComponent(wikiLanguage)}`} reloadDocument>
              {t("play.otherRace")}
            </Link>
          )}
          <Link className="text-blue-600 underline" to="/">
            {t("play.home")}
          </Link>
        </div>
        <p className="mt-2 text-xs text-gray-400">{errorCode}</p>
      </Centered>
    );
  }

  // Solo: race the same two pages again, or back to the Solo page for another race.
  const sameRaceHref =
    mode === "solo" && match !== null
      ? `${challengeUrl("", wikiLanguage, { from: match.startPageId, to: match.targetPageId })}${via ? `&via=${via}` : ""}`
      : replayHref;
  const againLinks =
    mode === "solo" ? (
      <>
        <Link to={sameRaceHref} reloadDocument className={seaButton.primary}>
          {t("play.againSame")}
        </Link>
        <Link to={`/solo?wiki=${encodeURIComponent(wikiLanguage)}`} reloadDocument className={seaButton.secondary}>
          {t("play.otherRace")}
        </Link>
        <Link to="/" className={seaButton.secondary}>
          {t("play.home")}
        </Link>
      </>
    ) : (
      <>
        <Link to={replayHref} reloadDocument className={seaButton.primary}>
          {t("play.again")}
        </Link>
        <Link to="/" className={seaButton.secondary}>
          {t("play.home")}
        </Link>
      </>
    );
  // A boat's race: how far it is from docking (or that it has docked). The crew
  // size comes from the server (board.needed), falling back only if an older
  // deploy didn't send it, so this note can't drift from the actual rule.
  const crew = boatCrew ?? 3;
  const boatNote =
    via === "boat" && arrived !== null
      ? arrived >= crew
        ? t("play.boatDocked")
        : t("play.boatProgress", { docked: arrived, needed: crew })
      : undefined;

  if (phase === "gaveup" || phase === "timeup") {
    const board = cardBoard(standing, t, false);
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
      // The Daily is a global race on one route, so its card hides the middle stops.
      // The Custom Daily is shared by its owner, who wants the path visible — show it.
      hideMiddleStops: mode === "daily",
      ...(board !== undefined ? { board } : {}),
      labels: cardLabels(t),
      locale: i18n.language,
    };
    return (
      <ResultScreen
        heading={
          phase === "timeup"
            ? t("play.timeUpTitle", { target: targetTitle })
            : t("play.gaveUpTitle", { target: targetTitle })
        }
        {...(phase === "timeup"
          ? { detail: t("play.timeUpDetail", { minutes: Math.round(limitMs / 60_000) }) }
          : {})}
        steps={steps}
        elapsedMs={elapsedMs}
        path={finalPath}
        shareData={shareData}
        reached={false}
        standing={standing}
        cardFormat={cardFormatFor(board)}
        challenge={challengeFor(false)}
        note={boatNote}
      >
        {againLinks}
      </ResultScreen>
    );
  }

  if (phase === "finished") {
    const board = cardBoard(standing, t, true);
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
      // The Daily is a global race on one route, so its card hides the middle stops.
      // The Custom Daily is shared by its owner, who wants the path visible — show it.
      hideMiddleStops: mode === "daily",
      // Both dailies print today's top 10 on the card (a taller one; see ResultScreen).
      ...(board !== undefined ? { board } : {}),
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
        reached
        best={bestResult}
        isNewBest={newBest}
        sameStartOnly={mode === "politics"}
        standing={standing}
        cardFormat={cardFormatFor(board)}
        challenge={challengeFor(true)}
        note={boatNote}
      >
        {againLinks}
      </ResultScreen>
    );
  }

  // playing
  return (
    <div>
      {/* The top bar, lined up with the article: home on the left, how to play on the right. */}
      <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 pt-2">
        <Link to="/" className="inline-flex min-h-11 items-center text-sm text-gray-500 hover:underline sm:min-h-9">
          {t("play.back")}
        </Link>
        <HowToPlayButton tone="page" />
      </div>
      {article !== null && (
        <Reader
          article={article}
          targetTitle={targetTitle}
          targetSummary={targetSummary}
          steps={steps}
          elapsedMs={elapsedMs}
          onNavigate={onNavigate}
          loading={navigating}
          ghost={ghost !== null ? { stepIndex: ghostStep, bestSteps: ghost.steps } : null}
          onGiveUp={onGiveUp}
          onPrefetch={onPrefetch}
          notice={notice}
          limitMs={limitMs}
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
