import { type ShareCardData, stepTitleTier } from "@wikirace/ui";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { SeaVoyage, seaButton } from "../components/SeaScene";
import { getChosenName } from "../lib/player";
import { cardLabels } from "../share/card-labels";
import { ResultScreen } from "./ResultScreen";
import {
  getArticle as apiGetArticle,
  getSession as apiGetSession,
  matchCancel as apiMatchCancel,
  matchJoin as apiMatchJoin,
  matchPoll as apiMatchPoll,
} from "../api/client";
import { cancelQueued, getPrefetched, prefetch } from "../game/prefetch";
import { withRetry } from "../lib/retry";
import { navErrorKey } from "../game/nav-errors";
import { type Notice, Reader } from "../game/Reader";
import {
  type PlayerSummary,
  type ServerFrame,
  buildFrame,
  findOpponent,
  findSelf,
  roomSocketUrl,
  uniqueRacerName,
} from "../game/match-socket";
import type { Article } from "../game/types";

export interface QuickDeps {
  getSession: typeof apiGetSession;
  matchJoin: typeof apiMatchJoin;
  matchPoll: typeof apiMatchPoll;
  matchCancel: typeof apiMatchCancel;
  getArticle: typeof apiGetArticle;
  createSocket: (roomId: string) => WebSocket;
}

const defaultDeps: QuickDeps = {
  getSession: apiGetSession,
  matchJoin: apiMatchJoin,
  matchPoll: apiMatchPoll,
  matchCancel: apiMatchCancel,
  getArticle: apiGetArticle,
  createSocket: (roomId) => new WebSocket(roomSocketUrl(roomId)),
};

type Phase = "searching" | "timeout" | "playing" | "finished" | "error";
const POLL_INTERVAL_MS = 1500;
/** Head-to-head races end after 10 minutes (the server's DEFAULT_MATCH_LIMIT_MS). */
const QUICK_LIMIT_MS = 10 * 60_000;

export function QuickMatch({ deps = defaultDeps }: { deps?: QuickDeps }) {
  const { t, i18n } = useTranslation();
  const [searchParams] = useSearchParams();
  const wikiLanguage = searchParams.get("wiki") ?? "en";

  const [phase, setPhase] = useState<Phase>("searching");
  // Matched with an opponent, waiting for the race to start.
  const [found, setFound] = useState(false);
  const [article, setArticle] = useState<Article | null>(null);
  const [targetTitle, setTargetTitle] = useState("");
  const [mySteps, setMySteps] = useState(0);
  const [oppSteps, setOppSteps] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [result, setResult] = useState<string>("draw");
  const [navigating, setNavigating] = useState(false);
  const [finalPath, setFinalPath] = useState<string[]>([]);
  // Whether *you* got to the target (the race can end on your opponent's finish).
  const [reachedTarget, setReachedTarget] = useState(false);
  const path = useRef<string[]>([]);
  const targetTitleRef = useRef("");
  const pendingTitle = useRef("");
  // A move is in flight: an ERROR frame now is that move's rejection.
  const navPending = useRef(false);
  // Why the last click didn't move you (an i18n key; translated when shown).
  const [notice, setNotice] = useState<{ key: string; id: number } | null>(null);
  const shownNotice = useMemo<Notice | null>(
    () => (notice === null ? null : { text: t(notice.key), id: notice.id }),
    [notice, t],
  );

  const ws = useRef<WebSocket | null>(null);
  const ticket = useRef<string | null>(null);
  const userId = useRef("");
  const myName = useRef("");
  const myPlayerId = useRef<string | null>(null);
  const oppPlayerId = useRef<string | null>(null);
  const target = useRef<number | null>(null);
  const startedAt = useRef(0);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelled = useRef(false);
  /** Set once MATCH_FINISHED arrives, so the socket closing afterwards isn't an error. */
  const matchOver = useRef(false);
  const [restartKey, setRestartKey] = useState(0);

  useEffect(() => {
    if (phase !== "playing") return;
    const id = setInterval(() => setElapsedMs(Date.now() - startedAt.current), 250);
    return () => clearInterval(id);
  }, [phase]);

  useEffect(() => {
    cancelled.current = false;

    function send(type: string, payload: unknown) {
      ws.current?.send(buildFrame(type, userId.current, payload));
    }

    async function handleFrame(frame: ServerFrame) {
      if (cancelled.current) return;
      switch (frame.type) {
        case "ROOM_SNAPSHOT": {
          const players = (frame.payload.players as PlayerSummary[]) ?? [];
          const self = findSelf(players, myName.current);
          const opp = findOpponent(players, myName.current);
          if (self) myPlayerId.current = self.playerId;
          if (opp) {
            oppPlayerId.current = opp.playerId;
            setOppSteps(opp.steps);
          }
          break;
        }
        case "MATCH_STARTED": {
          target.current = frame.payload.targetPageId as number;
          startedAt.current = Date.now();
          setPhase("playing");
          const startPageId = frame.payload.startPageId as number;
          const targetPageId = target.current;
          let first: Article;
          let targetArticle: Article;
          try {
            [first, targetArticle] = await Promise.all([
              withRetry(() => deps.getArticle(wikiLanguage, startPageId)),
              withRetry(() => deps.getArticle(wikiLanguage, targetPageId)),
            ]);
          } catch {
            if (!cancelled.current) setPhase("error");
            return;
          }
          if (cancelled.current) return;
          setArticle(first);
          setTargetTitle(targetArticle.title);
          targetTitleRef.current = targetArticle.title;
          path.current = [first.title];
          break;
        }
        case "NAVIGATION_ACK": {
          navPending.current = false;
          setMySteps((frame.payload.steps as number) ?? 0);
          const current = frame.payload.currentPageId as number;
          // Record the article actually reached, never the link's text (a link
          // reading "Politics" may lead elsewhere). Recorded now, by the best title
          // known, since the race can end before the next article loads.
          const pre = getPrefetched(wikiLanguage, pendingTitle.current);
          const known = pre !== null && pre.pageId === current ? pre : null;
          const reached = current === target.current;
          path.current = [
            ...path.current,
            reached ? targetTitleRef.current : (known?.title ?? pendingTitle.current),
          ];
          if (reached) {
            setFinalPath([...path.current]);
            setReachedTarget(true);
            setNavigating(false);
            return; // reached target; await MATCH_FINISHED
          }
          // Use the prefetched copy when it is the page we landed on (instant), else
          // fetch it — retrying, since the move already counted on the server.
          try {
            const next = known ?? (await withRetry(() => deps.getArticle(wikiLanguage, current)));
            // The page's own (display-variant) title replaces the link's.
            path.current = [...path.current.slice(0, -1), next.title];
            if (!cancelled.current) setArticle(next);
          } catch {
            if (!cancelled.current) setPhase("error");
          } finally {
            if (!cancelled.current) setNavigating(false);
          }
          break;
        }
        case "ERROR": {
          // A rejected move (e.g. the server couldn't reach Wikipedia): let the
          // player click again instead of freezing the board for the whole match,
          // and tell them why the click didn't move them.
          const wasMove = navPending.current;
          navPending.current = false;
          const code = frame.payload.code as string | undefined;
          const serverPage = frame.payload.currentPageId as number | undefined;
          if (wasMove && code === "NAV_OUT_OF_SYNC" && serverPage !== undefined) {
            // This screen fell behind the server: jump to where it has the player.
            setMySteps((frame.payload.steps as number | undefined) ?? 0);
            try {
              const page = await withRetry(() => deps.getArticle(wikiLanguage, serverPage));
              if (!cancelled.current) {
                path.current = [...path.current, page.title];
                setArticle(page);
                setNotice({ key: "play.nav.resynced", id: Date.now() });
              }
            } catch {
              if (!cancelled.current) setPhase("error");
            } finally {
              if (!cancelled.current) setNavigating(false);
            }
            break;
          }
          // NO_MATCH: the race just ended — MATCH_FINISHED follows; nothing to say.
          if (wasMove && code !== "NO_MATCH") setNotice({ key: navErrorKey(code), id: Date.now() });
          setNavigating(false);
          break;
        }
        case "PLAYER_PROGRESS": {
          if (frame.payload.playerId === oppPlayerId.current) {
            setOppSteps((frame.payload.steps as number) ?? 0);
          }
          break;
        }
        case "MATCH_FINISHED": {
          const results = (frame.payload.results as Array<{ playerId: string; result: string }>) ?? [];
          const mine = results.find((r) => r.playerId === myPlayerId.current);
          setResult(mine?.result ?? "draw");
          // If the race ended before you reached the target, keep the path you did walk.
          setFinalPath((prev) => (prev.length > 0 ? prev : [...path.current]));
          setPhase("finished");
          matchOver.current = true;
          ws.current?.close();
          break;
        }
      }
    }

    function connect(roomId: string) {
      const socket = deps.createSocket(roomId);
      ws.current = socket;
      socket.addEventListener("open", () => {
        send("JOIN_ROOM", { inviteCode: "", displayName: myName.current });
        send("READY", { ready: true });
      });
      socket.addEventListener("message", (event) => {
        void handleFrame(JSON.parse((event as MessageEvent).data as string) as ServerFrame);
      });
      // The connection failed (e.g. the upgrade was rate-limited) or dropped
      // mid-race: show the error screen instead of "searching…" / a dead board.
      const onLost = () => {
        // Only the live socket counts: a replaced/closed-by-us one may fire late.
        if (ws.current !== socket || cancelled.current || matchOver.current) return;
        setPhase("error");
      };
      socket.addEventListener("close", onLost);
      socket.addEventListener("error", onLost);
    }

    function poll() {
      pollTimer.current = setTimeout(async () => {
        if (cancelled.current || ticket.current === null) return;
        let r: Awaited<ReturnType<QuickDeps["matchPoll"]>>;
        try {
          r = await deps.matchPoll(ticket.current);
        } catch {
          // A transient failure (network, error page): keep waiting, try again.
          if (!cancelled.current) poll();
          return;
        }
        if (cancelled.current) return;
        if (r.status === "matched") {
          setFound(true);
          connect(r.roomId);
        } else if (r.status === "timeout") {
          setPhase("timeout");
        } else if (r.status === "expired") {
          search();
        } else {
          poll();
        }
      }, POLL_INTERVAL_MS);
    }

    /** startSearch, with any failure (network, non-JSON error page) shown as an error. */
    function search() {
      startSearch().catch(() => {
        if (!cancelled.current) setPhase("error");
      });
    }

    async function startSearch() {
      setPhase("searching");
      setFound(false);
      const session = await deps.getSession();
      if (cancelled.current) return;
      userId.current = session.userId;
      if (myName.current === "") myName.current = uniqueRacerName();
      const join = await deps.matchJoin(wikiLanguage);
      if (cancelled.current) return;
      if (join.status !== "matched" && join.status !== "waiting") {
        // e.g. a 429 body: no ticket, so polling would just loop on "expired".
        setPhase("error");
        return;
      }
      if (join.status === "matched") {
        setFound(true);
        connect(join.roomId);
      } else {
        ticket.current = join.ticket;
        poll();
      }
    }

    matchOver.current = false;
    search();

    return () => {
      cancelled.current = true;
      if (pollTimer.current !== null) clearTimeout(pollTimer.current);
      if (ticket.current !== null) void deps.matchCancel(ticket.current).catch(() => {});
      ws.current?.close();
    };
  }, [deps, wikiLanguage, restartKey]);

  function onNavigate(title: string) {
    if (article === null || navigating) return;
    setNavigating(true);
    navPending.current = true;
    cancelQueued();
    pendingTitle.current = title;
    ws.current?.send(buildFrame("NAVIGATE", userId.current, { fromPageId: article.pageId, toTitle: title }));
  }

  // Warm legal links (server KV cache) so the next article loads fast after the ACK.
  // `from`: the page they're on — the server only prefetches that page's links.
  const currentPageId = article?.pageId;
  const onPrefetch = useCallback(
    (title: string, urgent?: boolean) => {
      void prefetch(wikiLanguage, title, undefined, { urgent: urgent === true, from: currentPageId });
    },
    [wikiLanguage, currentPageId],
  );

  if (phase === "searching") {
    return (
      <SeaVoyage mood={found ? "found" : "search"}>
        <p
          role="status"
          className={found ? "text-lg font-semibold tracking-wide text-[#8A4210]" : "text-lg tracking-wide"}
        >
          {found ? t("quick.found") : t("quick.searching")}
        </p>
        <Link className="sea-link" to="/">
          {t("play.home")}
        </Link>
      </SeaVoyage>
    );
  }

  if (phase === "timeout") {
    return (
      <SeaVoyage mood="idle">
        <p className="text-lg">{t("quick.timeout")}</p>
        <div className="mt-2 flex gap-3">
          <button
            type="button"
            onClick={() => {
              ticket.current = null;
              setRestartKey((k) => k + 1);
            }}
            className={seaButton.skyPrimary}
          >
            {t("quick.keepWaiting")}
          </button>
          <Link to={`/solo?wiki=${wikiLanguage}`} className={seaButton.skySecondary}>
            {t("quick.switchSolo")}
          </Link>
        </div>
      </SeaVoyage>
    );
  }

  if (phase === "finished") {
    const label = result === "win" ? t("quick.win") : result === "lose" ? t("quick.lose") : t("quick.draw");
    const shareData: ShareCardData = {
      brand: "WikiRace",
      challengeNumber: t("modes.quick.title"),
      startTitle: finalPath[0] ?? "",
      targetTitle,
      nickname: getChosenName(),
      steps: mySteps,
      elapsedMs,
      percentile: null,
      challengeUrl: typeof location === "undefined" ? "" : location.origin,
      path: finalPath,
      // A title is earned by reaching the target, not by the step count alone.
      ...(reachedTarget ? { title: t(`titles.${stepTitleTier(mySteps)}`) } : {}),
      reached: reachedTarget,
      labels: cardLabels(t),
      locale: i18n.language,
    };
    return (
      <ResultScreen
        heading={`${label} · ${t("quick.opponent")}: ${oppSteps}`}
        steps={mySteps}
        elapsedMs={elapsedMs}
        path={finalPath}
        shareData={shareData}
        reached={reachedTarget}
      >
        <Link to={`/quick?wiki=${wikiLanguage}`} reloadDocument className={seaButton.primary}>
          {t("play.again")}
        </Link>
        <Link to="/" className={seaButton.secondary}>
          {t("play.home")}
        </Link>
      </ResultScreen>
    );
  }

  if (phase === "error") {
    return (
      <Centered>
        <p className="mb-4">{t("play.error")}</p>
        <Link className="text-blue-600 underline" to="/">
          {t("play.home")}
        </Link>
      </Centered>
    );
  }

  // The race has started; its first article is still on the way.
  if (article === null) {
    return (
      <SeaVoyage mood="sail">
        <p role="status" className="text-lg tracking-wide">
          {t("play.loading")}
        </p>
      </SeaVoyage>
    );
  }

  // playing
  return (
    <div>
      <div className="flex items-center justify-between px-4 pt-3 text-sm">
        <Link to="/" className="text-gray-500 hover:underline">
          {t("play.back")}
        </Link>
        <span className="text-gray-600">
          {t("quick.opponent")}: <strong>{oppSteps}</strong>
        </span>
      </div>
      {article !== null && (
        <Reader
          article={article}
          targetTitle={targetTitle}
          steps={mySteps}
          elapsedMs={elapsedMs}
          onNavigate={onNavigate}
          loading={navigating}
          onPrefetch={onPrefetch}
          notice={shownNotice}
          limitMs={QUICK_LIMIT_MS}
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
