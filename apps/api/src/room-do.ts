import {
  type ArticleLinks,
  DEFAULT_MATCH_LIMIT_MS,
  LinkSnapshot,
  SOLO_MATCH_LIMIT_MS,
  type NavigateCommand,
  type PlayerProgress,
  type PlayerResult,
  applyMove,
  effectiveDeadline,
  initialProgress,
  rankPlayers,
} from "@wikirace/game-core";
import { parseClientMessage } from "@wikirace/protocol";
import type { PlayerSummary, RoomStatus, ServerMessage } from "@wikirace/protocol";
import { WikipediaClient, normalizeTitle, wikiTarget } from "@wikirace/wikipedia";
import { isAnomalousResult } from "./anti-cheat";
import { articleCacheKey, linksFromCachedArticle, retryingFetch } from "./article-proxy";
import { submitDailyResult } from "./daily";
import type { Env } from "./env";
import { recordGhost } from "./ghost";
import { type MetricInput, emitMetric } from "./metrics";
import { hashInviteCode } from "./rooms";
import { resolveTitleCached } from "./title-cache";

/** Countdown before an agreed match officially begins. */
const COUNTDOWN_MS = 3000;
/** Minimum players for a private-room match to start. */
const MIN_PLAYERS = 2;

interface PlayerRecord {
  playerId: string;
  displayName: string;
  ready: boolean;
  steps: number;
  currentPageId: number | null;
}

interface RoomMeta {
  roomId: string;
  status: RoomStatus;
  stateVersion: number;
  seq: number;
}

/** Frozen per-match configuration + legal link graph (PRD §4.4). */
interface MatchConfig {
  matchId: string;
  startPageId: number;
  targetPageId: number;
  rulesetVersion: string;
  wikiLanguage: string;
  /** Known legal link graph. For live matches this is filled lazily per page. */
  links: ArticleLinks[];
  startedAt: number;
  /** Live matches (daily/politics/public) fetch each visited page's links on demand. */
  live?: boolean;
  /** Set for daily-challenge matches (for ranked submission). */
  challengeId?: string | null;
  /** Hard time limit; defaults to DEFAULT_MATCH_LIMIT_MS (single-player modes get longer). */
  limitMs?: number;
  /** Game mode recorded at settlement (solo/daily/politics/quick). */
  mode?: string;
  /**
   * Counts toward the mode's shared ranking (Politics, from a drawn start).
   * Settlement marks each finisher's row `is_ranked` unless the pace is implausible.
   */
  ranked?: boolean;
}

interface Challenge {
  startPageId: number;
  targetPageId: number;
  wikiLanguage: string;
  rulesetVersion: string;
  links: ArticleLinks[];
  /** Live matches (real articles, lazy link loading) set this; puzzles don't. */
  live?: boolean;
}

interface RoomInit {
  inviteCodeHash: string;
  hostUserId: string | null;
  roomType: string;
  expiresAt: number;
  challenge: Challenge;
}

interface SocketAttachment {
  playerId: string;
  userId: string;
}

/** Input to handleNavigate: destination is a page id, or a live link title. */
interface NavInput {
  actionId: string;
  fromPageId: number;
  toPageId?: number;
  toTitle?: string;
  serverTime: number;
  /**
   * What the calling Worker already knows from its own (same-colo) KV cache:
   * the from-page's legal link titles and the clicked title's page id. Only the
   * Worker sets this — never a client — and it is used only when `language`
   * matches the match's, so validation needs no Wikipedia call at all.
   */
  hints?: NavHints;
}

export interface NavHints {
  language: string;
  fromLinks?: string[];
  toPageId?: number;
}

/** In-memory link lists kept per DO instance (pages a player is on or about to be). */
const LINK_CACHE_MAX = 32;

interface NavEventRecord {
  userId: string;
  playerId: string;
  actionId: string;
  sequenceNumber: number;
  fromPageId: number;
  toPageId: number;
  pageRevisionId: number;
  serverTimestamp: number;
}

/**
 * Authoritative room/match Durable Object. One instance per room id.
 * Navigation is validated against the frozen link snapshot and persisted
 * before acknowledgement; settlement into D1 is idempotent. State survives
 * DO restarts (everything lives in DO storage).
 */
/**
 * The official time of a finished run — what settlement records and the
 * rankings show — for the ACK of the move that finished it. Nothing until then.
 */
function officialTime(progress: PlayerProgress, match: MatchConfig): { elapsedMs?: number } {
  return progress.finishedAt === null ? {} : { elapsedMs: progress.finishedAt - match.startedAt };
}

export class RoomDO {
  /** Injectable for tests; in production a default loader is built from env. */
  private linkLoader: ((pageId: number) => Promise<number[]>) | null = null;
  /** SLO metric sink; defaults to structured log emission, overridable in tests. */
  private metricSink: (input: MetricInput) => void = emitMetric;
  /** Injectable title→pageId resolver for WS navigate-by-title (live matches). */
  private titleResolver: ((title: string) => Promise<number | null>) | null = null;
  /** Injectable per-page legal link TITLES loader (fast validation). */
  private titlesLoader: ((pageId: number) => Promise<string[]>) | null = null;
  /** Link titles per `${language}:${pageId}`, loaded or loading (LINK_CACHE_MAX). */
  private readonly pageTitles = new Map<string, Promise<string[]>>();

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
  ) {}

  setLinkLoader(loader: (pageId: number) => Promise<number[]>): void {
    this.linkLoader = loader;
  }

  setMetricSink(sink: (input: MetricInput) => void): void {
    this.metricSink = sink;
  }

  setTitleResolver(resolver: (title: string) => Promise<number | null>): void {
    this.titleResolver = resolver;
  }

  setTitlesLoader(loader: (pageId: number) => Promise<string[]>): void {
    this.titlesLoader = loader;
  }

  /**
   * The legal link TITLES of a page. Reuses the article proxy's KV cache (the
   * client just fetched this page to render it) → usually zero upstream calls,
   * avoiding resolving hundreds of link titles to page ids per move.
   */
  private loadPageTitles(match: MatchConfig, pageId: number): Promise<string[]> {
    const key = `${match.wikiLanguage}:${pageId}`;
    const known = this.pageTitles.get(key);
    if (known !== undefined) return known;
    const loading =
      this.titlesLoader !== null
        ? this.titlesLoader(pageId)
        : this.fetchPageTitles(match.wikiLanguage, pageId);
    this.pageTitles.set(key, loading);
    if (this.pageTitles.size > LINK_CACHE_MAX) {
      const oldest = this.pageTitles.keys().next().value;
      if (oldest !== undefined) this.pageTitles.delete(oldest);
    }
    // Keep only good answers: a failure or an empty list is retried next time.
    loading.then(
      (titles) => {
        if (titles.length === 0) this.pageTitles.delete(key);
      },
      () => this.pageTitles.delete(key),
    );
    return loading;
  }

  /** KV (the article the player was served) → one live action=parse request. */
  private async fetchPageTitles(language: string, pageId: number): Promise<string[]> {
    const cached = linksFromCachedArticle(
      await this.env.CACHE.get(articleCacheKey(language, pageId)).catch(() => null),
    );
    if (cached !== null) return cached;
    const client = new WikipediaClient({
      ...wikiTarget(language),
      fetch: retryingFetch((u, init) => fetch(u, init)),
    });
    const result = await client.fetchParsedById(pageId);
    return result.kind === "article" ? result.article.links : [];
  }

  /**
   * Start loading a page's links in the background — the page a player just
   * moved to — so their next click validates without waiting on Wikipedia.
   * The promise is cached, so the click that follows simply awaits it.
   */
  private warmPageTitles(match: MatchConfig, pageId: number): void {
    this.loadPageTitles(match, pageId).catch(() => {
      // best-effort; the click path loads (and reports) it again
    });
  }

  /** Resolve a clicked link title to its page id (injected resolver, else live). */
  private async resolveToPageId(match: MatchConfig, title: string): Promise<number | null> {
    if (this.titleResolver !== null) return await this.titleResolver(title);
    // Cached: usually already resolved by the client's prefetch of this link.
    return resolveTitleCached(this.env, match.wikiLanguage, title);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const roomId = url.pathname.split("/")[1] ?? "";

    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      await this.ensureMeta(roomId);
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }

    if (request.method === "POST" && url.pathname.endsWith("/init")) {
      await this.ensureMeta(roomId);
      const config = (await request.json()) as RoomInit;
      await this.initRoom(config);
      return Response.json({ ok: true });
    }

    // Solo mode: single player, driven over HTTP (no WebSocket opponent).
    if (request.method === "POST" && url.pathname.endsWith("/solo/start")) {
      await this.ensureMeta(roomId);
      const body = (await request.json()) as {
        userId: string;
        displayName: string;
        challenge: Challenge;
      };
      await this.ensurePlayer(body.userId, body.displayName);
      await this.startMatch({ ...body.challenge, startedAt: Date.now() });
      return Response.json({
        matchId: await this.getMatchId(),
        startPageId: body.challenge.startPageId,
        targetPageId: body.challenge.targetPageId,
        wikiLanguage: body.challenge.wikiLanguage,
      });
    }

    if (request.method === "POST" && url.pathname.endsWith("/live/start")) {
      await this.ensureMeta(roomId);
      const body = (await request.json()) as {
        userId: string;
        displayName: string;
        challenge: {
          challengeId?: string | null;
          startPageId: number;
          targetPageId: number;
          wikiLanguage: string;
          rulesetVersion: string;
          mode?: string;
          ranked?: boolean;
        };
      };
      await this.ensurePlayer(body.userId, body.displayName);
      await this.startLiveMatch({
        startPageId: body.challenge.startPageId,
        targetPageId: body.challenge.targetPageId,
        rulesetVersion: body.challenge.rulesetVersion,
        wikiLanguage: body.challenge.wikiLanguage,
        challengeId: body.challenge.challengeId ?? null,
        ...(body.challenge.mode !== undefined ? { mode: body.challenge.mode } : {}),
        ...(body.challenge.ranked === true ? { ranked: true } : {}),
        // Single-player (solo/daily/politics): a long cap that only ends games
        // left open, never one being played.
        limitMs: SOLO_MATCH_LIMIT_MS,
      });
      // No link warm-up here: these single-player modes navigate over HTTP, and the
      // Worker hands each move the links from its own cache (see NavHints).
      return Response.json({
        matchId: await this.getMatchId(),
        startPageId: body.challenge.startPageId,
        targetPageId: body.challenge.targetPageId,
        wikiLanguage: body.challenge.wikiLanguage,
        limitMs: SOLO_MATCH_LIMIT_MS,
      });
    }

    if (request.method === "POST" && url.pathname.endsWith("/navigate")) {
      const body = (await request.json()) as {
        userId: string;
        actionId: string;
        fromPageId: number;
        toPageId?: number;
        toTitle?: string;
        hints?: NavHints;
      };
      const response = await this.handleNavigate(body.userId, {
        actionId: body.actionId,
        fromPageId: body.fromPageId,
        ...(body.toPageId !== undefined ? { toPageId: body.toPageId } : {}),
        ...(body.toTitle !== undefined ? { toTitle: body.toTitle } : {}),
        ...(body.hints !== undefined ? { hints: body.hints } : {}),
        serverTime: Date.now(),
      });
      return Response.json(response);
    }

    return new Response("Expected WebSocket upgrade", { status: 426 });
  }

  async initRoom(config: RoomInit): Promise<void> {
    await this.ctx.storage.put("room", config);
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    let parsed;
    try {
      const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
      parsed = parseClientMessage(JSON.parse(text));
    } catch {
      await this.sendError(ws, "BAD_MESSAGE", "Malformed or invalid message");
      return;
    }

    switch (parsed.type) {
      case "JOIN_ROOM":
        await this.handleJoin(
          ws,
          parsed.playerSession,
          parsed.payload.inviteCode,
          parsed.payload.displayName,
        );
        break;
      case "READY": {
        const attachment = ws.deserializeAttachment() as SocketAttachment | null;
        if (attachment === null) {
          await this.sendError(ws, "NOT_JOINED", "Join the room before readying up");
          break;
        }
        await this.handleReady(attachment.userId, parsed.payload.ready);
        break;
      }
      case "RESUME":
        await this.handleResume(ws, parsed.playerSession, parsed.payload.lastSequenceNumber);
        break;
      case "PING":
        await this.sendSnapshot(ws);
        break;
      case "NAVIGATE": {
        const attachment = ws.deserializeAttachment() as SocketAttachment | null;
        if (attachment === null) {
          await this.sendError(ws, "NOT_JOINED", "Join the room before navigating");
          break;
        }
        // handleNavigate resolves/validates the destination (page id or title).
        const response = await this.handleNavigate(attachment.userId, {
          actionId: parsed.actionId,
          fromPageId: parsed.payload.fromPageId,
          ...(parsed.payload.toPageId !== undefined ? { toPageId: parsed.payload.toPageId } : {}),
          ...(parsed.payload.toTitle !== undefined ? { toTitle: parsed.payload.toTitle } : {}),
          serverTime: Date.now(),
        });
        ws.send(JSON.stringify(response));
        break;
      }
      default:
        await this.sendError(ws, "NOT_IMPLEMENTED", `${parsed.type} is not handled yet`);
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    if (attachment !== null) {
      await this.broadcastPlayerEvent("PLAYER_DISCONNECTED", attachment.playerId);
    }
    await this.broadcastSnapshot();
  }

  /** DO alarm: the opponent finishing window (or hard cap) elapsed → settle. */
  async alarm(): Promise<void> {
    await this.settle();
  }

  // ---- Match lifecycle ----

  async startMatch(config: Omit<MatchConfig, "matchId">): Promise<void> {
    const meta = await this.ensureMeta("");
    meta.status = "in_progress";
    meta.stateVersion += 1;
    await this.ctx.storage.put("meta", meta);

    const full: MatchConfig = { ...config, matchId: crypto.randomUUID() };
    await this.ctx.storage.put("match", full);

    const players = await this.loadPlayers();
    const progress: Record<string, PlayerProgress> = {};
    for (const record of Object.values(players)) {
      progress[record.playerId] = initialProgress(config.startPageId);
      record.currentPageId = config.startPageId;
      record.steps = 0;
    }
    await this.ctx.storage.put("progress", progress);
    await this.ctx.storage.put("players", players);

    // Hard cap: settle if nobody finishes within the match time limit.
    const capAt = config.startedAt + (config.limitMs ?? DEFAULT_MATCH_LIMIT_MS);
    if (capAt > Date.now()) {
      await this.ctx.storage.setAlarm(capAt);
    }
  }

  /** Start a live match (arbitrary start/target); the link graph is built lazily. */
  async startLiveMatch(config: {
    startPageId: number;
    targetPageId: number;
    rulesetVersion: string;
    wikiLanguage: string;
    challengeId?: string | null;
    mode?: string;
    limitMs?: number;
    ranked?: boolean;
  }): Promise<void> {
    await this.startMatch({
      startPageId: config.startPageId,
      targetPageId: config.targetPageId,
      rulesetVersion: config.rulesetVersion,
      wikiLanguage: config.wikiLanguage,
      links: [],
      startedAt: Date.now(),
      live: true,
      challengeId: config.challengeId ?? null,
      ...(config.mode !== undefined ? { mode: config.mode } : {}),
      ...(config.limitMs !== undefined ? { limitMs: config.limitMs } : {}),
      ...(config.ranked === true ? { ranked: true } : {}),
    });
  }

  /** Resolve a page's legal link page ids (injected loader, else Wikipedia + KV). */
  private async loadPageLinks(match: MatchConfig, pageId: number): Promise<number[]> {
    if (this.linkLoader !== null) return await this.linkLoader(pageId);
    const client = new WikipediaClient({
      language: match.wikiLanguage,
      fetch: retryingFetch((u, init) => fetch(u, init)),
    });
    return client.getArticleLinkIds(pageId);
  }

  async ensurePlayer(userId: string, displayName: string): Promise<PlayerRecord> {
    const players = await this.loadPlayers();
    let record = players[userId];
    if (!record) {
      record = {
        playerId: crypto.randomUUID(),
        displayName,
        ready: false,
        steps: 0,
        currentPageId: null,
      };
      players[userId] = record;
    } else {
      record.displayName = displayName;
    }
    await this.ctx.storage.put("players", players);
    return record;
  }

  async handleNavigate(userId: string, input: NavInput): Promise<ServerMessage> {
    const processingStartedAt = Date.now();
    const meta = await this.ensureMeta("");
    const match = await this.ctx.storage.get<MatchConfig>("match");
    if (match === undefined || meta.status !== "in_progress") {
      // A retry of a move that already counted (typically the winning one, whose
      // response was lost) gets its ACK back, not "no match".
      if (match !== undefined) {
        const record = (await this.loadPlayers())[userId];
        const progress = record ? (await this.loadProgress())[record.playerId] : undefined;
        if (progress?.appliedActionIds.includes(input.actionId)) {
          return this.ackEvent(meta, {
            actionId: input.actionId,
            accepted: true,
            steps: progress.steps,
            currentPageId: progress.currentPageId,
            stateVersion: meta.stateVersion,
            ...officialTime(progress, match),
          });
        }
      }
      return this.errorEvent(meta, "NO_MATCH", "No match in progress");
    }

    // Cheap early check; the authoritative state is re-read below, after the
    // network awaits.
    if (!(await this.loadPlayers())[userId]) {
      return this.errorEvent(meta, "NOT_JOINED", "Player has not joined this room");
    }

    let toPageId = input.toPageId;
    let snapshot: LinkSnapshot;

    // Worker-supplied knowledge, trusted only for this match's language.
    const hints = input.hints?.language === match.wikiLanguage ? input.hints : undefined;

    if (match.live === true && input.toTitle !== undefined && input.toPageId === undefined) {
      // Fast path: validate the clicked link by TITLE against the current page's
      // link titles (from KV cache) and resolve only that one title to a page id
      // — avoids resolving hundreds of links per move.
      let titles: string[];
      try {
        titles = hints?.fromLinks ?? (await this.loadPageTitles(match, input.fromPageId));
      } catch {
        this.metricSink({ name: "upstream_error", value: 1, tags: { phase: "link_load" } });
        return this.errorEvent(meta, "UPSTREAM_ERROR", "Failed to load page links");
      }
      const legal = new Set(titles.map((t) => normalizeTitle(t)));
      if (!legal.has(normalizeTitle(input.toTitle))) {
        return this.errorEvent(meta, "NAV_ILLEGAL", "Navigation rejected (illegal)");
      }
      let resolved: number | null;
      try {
        resolved = hints?.toPageId ?? (await this.resolveToPageId(match, input.toTitle));
      } catch {
        this.metricSink({ name: "upstream_error", value: 1, tags: { phase: "resolve" } });
        return this.errorEvent(meta, "UPSTREAM_ERROR", "Failed to resolve link");
      }
      if (resolved === null) {
        return this.errorEvent(meta, "UNRESOLVED_LINK", "Could not resolve link");
      }
      toPageId = resolved;
      snapshot = new LinkSnapshot([{ pageId: input.fromPageId, linkedPageIds: [resolved] }]);
    } else if (match.live === true) {
      // Legacy page-id path (explicit toPageId, e.g. tests): lazily load full ids.
      if (!match.links.some((a) => a.pageId === input.fromPageId)) {
        let linkedPageIds: number[];
        try {
          linkedPageIds = await this.loadPageLinks(match, input.fromPageId);
        } catch {
          this.metricSink({ name: "upstream_error", value: 1, tags: { phase: "link_load" } });
          return this.errorEvent(meta, "UPSTREAM_ERROR", "Failed to load page links");
        }
        match.links.push({ pageId: input.fromPageId, linkedPageIds });
        await this.ctx.storage.put("match", match);
      }
      snapshot = new LinkSnapshot(match.links);
    } else {
      snapshot = new LinkSnapshot(match.links); // puzzle: prebuilt snapshot
    }

    if (toPageId === undefined) {
      return this.errorEvent(meta, "BAD_MESSAGE", "Navigation needs a destination");
    }

    // Re-read the mutable state only NOW. While this request awaited KV or
    // Wikipedia above, the object kept serving other requests — the opponent's
    // moves, or a retry of this same action — so anything read before those
    // awaits may be stale, and writing it back would erase their update. From
    // here on there is only storage I/O, which input gates keep atomic.
    const freshMeta = await this.ensureMeta("");
    if (freshMeta.status !== "in_progress") {
      return this.errorEvent(freshMeta, "NO_MATCH", "No match in progress");
    }
    const players = await this.loadPlayers();
    const record = players[userId];
    if (!record) {
      return this.errorEvent(freshMeta, "NOT_JOINED", "Player has not joined this room");
    }
    const progressMap = await this.loadProgress();
    const progress = progressMap[record.playerId] ?? initialProgress(match.startPageId);

    const command: NavigateCommand = {
      actionId: input.actionId,
      fromPageId: input.fromPageId,
      toPageId,
      serverTime: input.serverTime,
    };
    const result = applyMove(progress, command, snapshot, match.targetPageId);

    if (!result.accepted) {
      const reason = result.rejection ?? "rejected";
      // Tell the client where the server has it, so a client that fell behind
      // (a lost response, a second tab) can jump there instead of being stuck.
      return this.errorEvent(freshMeta, `NAV_${reason.toUpperCase()}`, `Navigation rejected (${reason})`, {
        currentPageId: progress.currentPageId,
        steps: progress.steps,
      });
    }

    if (result.rejection === null) {
      progressMap[record.playerId] = result.progress;
      await this.ctx.storage.put("progress", progressMap);
      record.steps = result.progress.steps;
      record.currentPageId = result.progress.currentPageId;
      players[userId] = record;
      await this.ctx.storage.put("players", players);
      freshMeta.stateVersion += 1;

      await this.recordNavEvent({
        userId,
        playerId: record.playerId,
        actionId: command.actionId,
        sequenceNumber: result.progress.steps,
        fromPageId: command.fromPageId,
        toPageId: command.toPageId,
        pageRevisionId: 0,
        serverTimestamp: command.serverTime,
      });

      await this.broadcastProgress(record.playerId, result.progress.steps, result.progress.currentPageId);

      if (result.finished) {
        await this.onPlayerFinished(match);
      } else if (input.toTitle !== undefined && input.hints === undefined) {
        // A WebSocket race (no Worker in between to bring the links): the player
        // is reading the new page now, so get its links ready for their next click.
        this.warmPageTitles(match, result.progress.currentPageId);
      }
    }

    this.metricSink({
      name: "navigation_ack_latency_ms",
      value: Date.now() - processingStartedAt,
      tags: { matchId: match.matchId, live: match.live === true ? 1 : 0 },
    });

    return this.ackEvent(freshMeta, {
      actionId: command.actionId,
      accepted: true,
      steps: result.progress.steps,
      currentPageId: result.progress.currentPageId,
      stateVersion: freshMeta.stateVersion,
      ...officialTime(result.progress, match),
    });
  }

  async getProgress(userId: string): Promise<PlayerProgress | null> {
    const players = await this.loadPlayers();
    const record = players[userId];
    if (!record) return null;
    const progressMap = await this.loadProgress();
    return progressMap[record.playerId] ?? null;
  }

  async getMatchId(): Promise<string | null> {
    const match = await this.ctx.storage.get<MatchConfig>("match");
    return match?.matchId ?? null;
  }

  /** Settle the match once (idempotent): rank, persist to D1, broadcast MATCH_FINISHED. */
  async settle(): Promise<void> {
    const meta = await this.ensureMeta("");
    if (meta.status === "finished") {
      // Idempotency guard caught a repeat settle (duplicate alarm / retry). This
      // is benign, but a spike means the alarm/retry path is misbehaving (PRD §9).
      this.metricSink({ name: "settlement_duplicate", value: 1, tags: { roomId: meta.roomId } });
      return;
    }
    const match = await this.ctx.storage.get<MatchConfig>("match");
    if (match === undefined) return;

    const players = await this.loadPlayers();
    const progressMap = await this.loadProgress();
    const navEvents = (await this.ctx.storage.get<NavEventRecord[]>("navEvents")) ?? [];
    const finishedAt = Date.now();

    const results: PlayerResult[] = Object.values(players).map((record) => {
      const p = progressMap[record.playerId];
      if (p !== undefined && p.finishedAt !== null) {
        return {
          playerId: record.playerId,
          finished: true,
          steps: p.steps,
          elapsedMs: p.finishedAt - match.startedAt,
          serverFinishedAt: p.finishedAt,
        };
      }
      return {
        playerId: record.playerId,
        finished: false,
        steps: null,
        elapsedMs: null,
        serverFinishedAt: null,
      };
    });

    const ranked = rankPlayers(results);

    await this.writeSettlement(meta, match, players, progressMap, navEvents, ranked, finishedAt);

    // Daily-challenge matches submit each finisher's result (first ranks; PRD §3.1).
    if (match.challengeId !== undefined && match.challengeId !== null) {
      for (const [userId, record] of Object.entries(players)) {
        const p = progressMap[record.playerId];
        if (p !== undefined && p.finishedAt !== null) {
          await submitDailyResult(this.env, {
            challengeId: match.challengeId,
            wikiLanguage: match.wikiLanguage,
            userId,
            matchId: match.matchId,
            steps: p.steps,
            elapsedMs: p.finishedAt - match.startedAt,
            finished: true,
          });
        }
      }
    }

    // Record a ghost from each finisher's path + relative timestamps (PRD §3.5).
    for (const record of Object.values(players)) {
      const p = progressMap[record.playerId];
      if (p !== undefined && p.finishedAt !== null) {
        const path = navEvents
          .filter((e) => e.playerId === record.playerId)
          .sort((a, b) => a.sequenceNumber - b.sequenceNumber)
          .map((e) => ({ toPageId: e.toPageId, relativeMs: e.serverTimestamp - match.startedAt }));
        await recordGhost(this.env, {
          sourceMatchId: match.matchId,
          wikiLanguage: match.wikiLanguage,
          startPageId: match.startPageId,
          targetPageId: match.targetPageId,
          rulesetVersion: match.rulesetVersion,
          path,
          visibility: "public",
        });
      }
    }

    meta.status = "finished";
    await this.ctx.storage.put("meta", meta);
    await this.ctx.storage.deleteAlarm();

    this.metricSink({
      name: "settlement_committed",
      value: 1,
      tags: { matchId: match.matchId, players: ranked.length, navEvents: navEvents.length },
    });

    await this.broadcastMatchFinished(meta, match, players, progressMap, ranked, finishedAt);
  }

  // ---- Internals ----

  private async onPlayerFinished(match: MatchConfig): Promise<void> {
    if (await this.allPlayersFinished()) {
      await this.settle();
      return;
    }
    const progressMap = await this.loadProgress();
    const first = this.earliestFinish(progressMap);
    if (first !== null) {
      const deadline = effectiveDeadline(match.startedAt, first, match.limitMs);
      if (deadline <= Date.now()) {
        await this.settle();
      } else {
        await this.ctx.storage.setAlarm(deadline);
      }
    }
  }

  private async allPlayersFinished(): Promise<boolean> {
    const players = await this.loadPlayers();
    const progressMap = await this.loadProgress();
    const ids = Object.values(players).map((r) => r.playerId);
    if (ids.length === 0) return false;
    return ids.every((id) => {
      const p = progressMap[id];
      return p !== undefined && p.finishedAt !== null;
    });
  }

  private earliestFinish(progressMap: Record<string, PlayerProgress>): number | null {
    const times = Object.values(progressMap)
      .map((p) => p.finishedAt)
      .filter((t): t is number => t !== null);
    return times.length === 0 ? null : Math.min(...times);
  }

  private async recordNavEvent(event: NavEventRecord): Promise<void> {
    const events = (await this.ctx.storage.get<NavEventRecord[]>("navEvents")) ?? [];
    events.push(event);
    await this.ctx.storage.put("navEvents", events);
  }

  private async writeSettlement(
    meta: RoomMeta,
    match: MatchConfig,
    players: Record<string, PlayerRecord>,
    progressMap: Record<string, PlayerProgress>,
    navEvents: NavEventRecord[],
    ranked: ReturnType<typeof rankPlayers>,
    finishedAt: number,
  ): Promise<void> {
    const db = this.env.DB;
    const rankByPlayer = new Map(ranked.map((r) => [r.playerId, r]));
    const statements: D1PreparedStatement[] = [];

    // Rooms (private + matched) have a D1 `rooms` row and a stored config; solo
    // matches have neither, so their room_id is null.
    const roomConfig = await this.ctx.storage.get<RoomInit>("room");
    const roomRef = roomConfig !== undefined && meta.roomId !== "" ? meta.roomId : null;
    const mode = match.mode ?? roomConfig?.roomType ?? "solo";

    statements.push(
      db
        .prepare(
          "INSERT OR IGNORE INTO matches (id, room_id, challenge_id, mode, wiki_language, start_page_id, target_page_id, ruleset_version, status, started_at, finished_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        )
        .bind(
          match.matchId,
          roomRef,
          null,
          mode,
          match.wikiLanguage,
          match.startPageId,
          match.targetPageId,
          match.rulesetVersion,
          "finished",
          match.startedAt,
          finishedAt,
        ),
    );

    for (const [userId, record] of Object.entries(players)) {
      const p = progressMap[record.playerId];
      const rank = rankByPlayer.get(record.playerId);
      const finished = p !== undefined && p.finishedAt !== null;
      const elapsedMs = finished ? (p as PlayerProgress).finishedAt! - match.startedAt : null;
      // Ranked: a finish in a ranked match, at a pace a person can manage.
      const ranked =
        match.ranked === true && elapsedMs !== null && !isAnomalousResult((p as PlayerProgress).steps, elapsedMs);
      statements.push(
        db
          .prepare(
            "INSERT OR IGNORE INTO match_players (match_id, user_id, steps, elapsed_ms, finished_at, result, is_ranked) VALUES (?,?,?,?,?,?,?)",
          )
          .bind(
            match.matchId,
            userId,
            p?.steps ?? 0,
            elapsedMs,
            finished ? (p as PlayerProgress).finishedAt : null,
            rank?.outcome ?? "dnf",
            ranked ? 1 : 0,
          ),
      );
    }

    for (const ev of navEvents) {
      statements.push(
        db
          .prepare(
            "INSERT OR IGNORE INTO navigation_events (id, match_id, user_id, action_id, sequence_number, from_page_id, to_page_id, page_revision_id, server_timestamp) VALUES (?,?,?,?,?,?,?,?,?)",
          )
          .bind(
            crypto.randomUUID(),
            match.matchId,
            ev.userId,
            ev.actionId,
            ev.sequenceNumber,
            ev.fromPageId,
            ev.toPageId,
            ev.pageRevisionId,
            ev.serverTimestamp,
          ),
      );
    }

    await db.batch(statements);
  }

  private async broadcastMatchFinished(
    meta: RoomMeta,
    match: MatchConfig,
    players: Record<string, PlayerRecord>,
    progressMap: Record<string, PlayerProgress>,
    ranked: ReturnType<typeof rankPlayers>,
    finishedAt: number,
  ): Promise<void> {
    const rankByPlayer = new Map(ranked.map((r) => [r.playerId, r]));
    const resultItems = Object.values(players).map((record) => {
      const p = progressMap[record.playerId];
      const rank = rankByPlayer.get(record.playerId);
      const finished = p !== undefined && p.finishedAt !== null;
      return {
        playerId: record.playerId,
        steps: p?.steps ?? 0,
        elapsedMs: finished ? (p as PlayerProgress).finishedAt! - match.startedAt : 0,
        result: rank?.outcome ?? "dnf",
        rank: rank?.rank ?? 1,
      };
    });

    meta.seq += 1;
    await this.ctx.storage.put("meta", meta);
    const message: ServerMessage = {
      type: "MATCH_FINISHED",
      protocolVersion: 1,
      matchId: meta.roomId,
      sequenceNumber: meta.seq,
      payload: { finishedAt, results: resultItems },
    };
    this.broadcast(JSON.stringify(message));
  }

  private async broadcastProgress(
    playerId: string,
    steps: number,
    currentPageId: number,
  ): Promise<void> {
    const meta = await this.ensureMeta("");
    meta.seq += 1;
    await this.ctx.storage.put("meta", meta);
    const message: ServerMessage = {
      type: "PLAYER_PROGRESS",
      protocolVersion: 1,
      matchId: meta.roomId,
      sequenceNumber: meta.seq,
      payload: { playerId, steps, currentPageId },
    };
    this.broadcast(JSON.stringify(message));
  }

  private async handleJoin(
    ws: WebSocket,
    userId: string,
    inviteCode: string,
    displayName: string,
  ): Promise<void> {
    const room = await this.ctx.storage.get<RoomInit>("room");
    if (room && room.inviteCodeHash) {
      const hash = await hashInviteCode(inviteCode);
      if (hash !== room.inviteCodeHash) {
        await this.sendError(ws, "BAD_INVITE", "Invalid invite code");
        return;
      }
    }
    const record = await this.ensurePlayer(userId, displayName);
    const attachment: SocketAttachment = { playerId: record.playerId, userId };
    ws.serializeAttachment(attachment);
    await this.broadcastSnapshot();
  }

  /**
   * Re-attach a reconnecting player's socket and resync via a full snapshot
   * (plus MATCH_STARTED if in progress). Resuming never changes steps and the
   * clock keeps running (elapsed is derived from the server startedAt).
   */
  private async handleResume(
    ws: WebSocket,
    userId: string,
    _lastSequenceNumber: number,
  ): Promise<void> {
    const processingStartedAt = Date.now();
    const players = await this.loadPlayers();
    const record = players[userId];
    if (!record) {
      await this.sendError(ws, "UNKNOWN_PLAYER", "No such player to resume");
      return;
    }
    ws.serializeAttachment({ playerId: record.playerId, userId });
    await this.broadcastPlayerEvent("PLAYER_RECONNECTED", record.playerId);
    await this.sendSnapshot(ws);

    const match = await this.ctx.storage.get<MatchConfig>("match");
    const meta = await this.ensureMeta("");
    this.metricSink({
      name: "reconnect_latency_ms",
      value: Date.now() - processingStartedAt,
      tags: { playerId: record.playerId },
    });
    if (match !== undefined && meta.status === "in_progress") {
      meta.seq += 1;
      await this.ctx.storage.put("meta", meta);
      const message: ServerMessage = {
        type: "MATCH_STARTED",
        protocolVersion: 1,
        matchId: meta.roomId,
        sequenceNumber: meta.seq,
        payload: {
          startPageId: match.startPageId,
          targetPageId: match.targetPageId,
          wikiLanguage: match.wikiLanguage,
          rulesetVersion: match.rulesetVersion,
          startedAt: match.startedAt,
        },
      };
      ws.send(JSON.stringify(message));
    }
  }

  private async broadcastPlayerEvent(
    type: "PLAYER_DISCONNECTED" | "PLAYER_RECONNECTED",
    playerId: string,
  ): Promise<void> {
    const meta = await this.ensureMeta("");
    meta.seq += 1;
    await this.ctx.storage.put("meta", meta);
    const message: ServerMessage = {
      type,
      protocolVersion: 1,
      matchId: meta.roomId,
      sequenceNumber: meta.seq,
      payload: { playerId },
    };
    this.broadcast(JSON.stringify(message));
  }

  private async handleReady(userId: string, ready: boolean): Promise<void> {
    const players = await this.loadPlayers();
    const record = players[userId];
    if (!record) return;
    record.ready = ready;
    players[userId] = record;
    await this.ctx.storage.put("players", players);
    await this.broadcastSnapshot();
    await this.maybeStartMatch();
  }

  private async maybeStartMatch(): Promise<void> {
    const meta = await this.ensureMeta("");
    if (meta.status !== "waiting") return;

    const players = Object.values(await this.loadPlayers());
    if (players.length < MIN_PLAYERS) return;
    if (!players.every((p) => p.ready)) return;

    const room = await this.ctx.storage.get<RoomInit>("room");
    if (!room) return;

    const startedAt = Date.now() + COUNTDOWN_MS;
    await this.startMatch({
      startPageId: room.challenge.startPageId,
      targetPageId: room.challenge.targetPageId,
      rulesetVersion: room.challenge.rulesetVersion,
      wikiLanguage: room.challenge.wikiLanguage,
      links: room.challenge.links,
      startedAt,
      ...(room.challenge.live === true ? { live: true } : {}),
    });
    await this.broadcastMatchStarted(room.challenge, startedAt);
  }

  private async broadcastMatchStarted(challenge: Challenge, startedAt: number): Promise<void> {
    const meta = await this.ensureMeta("");
    meta.seq += 1;
    await this.ctx.storage.put("meta", meta);
    const message: ServerMessage = {
      type: "MATCH_STARTED",
      protocolVersion: 1,
      matchId: meta.roomId,
      sequenceNumber: meta.seq,
      payload: {
        startPageId: challenge.startPageId,
        targetPageId: challenge.targetPageId,
        wikiLanguage: challenge.wikiLanguage,
        rulesetVersion: challenge.rulesetVersion,
        startedAt,
      },
    };
    this.broadcast(JSON.stringify(message));
  }

  private async ensureMeta(roomId: string): Promise<RoomMeta> {
    let meta = await this.ctx.storage.get<RoomMeta>("meta");
    if (!meta) {
      meta = { roomId, status: "waiting", stateVersion: 0, seq: 0 };
      await this.ctx.storage.put("meta", meta);
    }
    return meta;
  }

  private async loadPlayers(): Promise<Record<string, PlayerRecord>> {
    return (await this.ctx.storage.get<Record<string, PlayerRecord>>("players")) ?? {};
  }

  private async loadProgress(): Promise<Record<string, PlayerProgress>> {
    return (await this.ctx.storage.get<Record<string, PlayerProgress>>("progress")) ?? {};
  }

  private connectedPlayerIds(): Set<string> {
    const ids = new Set<string>();
    for (const sock of this.ctx.getWebSockets()) {
      const att = sock.deserializeAttachment() as SocketAttachment | null;
      if (att?.playerId) ids.add(att.playerId);
    }
    return ids;
  }

  private async buildSnapshot(meta: RoomMeta): Promise<ServerMessage> {
    const players = await this.loadPlayers();
    const connected = this.connectedPlayerIds();
    const summaries: PlayerSummary[] = Object.values(players).map((p) => ({
      playerId: p.playerId,
      displayName: p.displayName,
      ready: p.ready,
      connected: connected.has(p.playerId),
      steps: p.steps,
      currentPageId: p.currentPageId,
    }));
    return {
      type: "ROOM_SNAPSHOT",
      protocolVersion: 1,
      matchId: meta.roomId,
      sequenceNumber: meta.seq,
      payload: { status: meta.status, stateVersion: meta.stateVersion, players: summaries },
    };
  }

  private async broadcastSnapshot(): Promise<void> {
    const meta = await this.ensureMeta("");
    meta.seq += 1;
    meta.stateVersion += 1;
    await this.ctx.storage.put("meta", meta);
    this.broadcast(JSON.stringify(await this.buildSnapshot(meta)));
  }

  private async sendSnapshot(ws: WebSocket): Promise<void> {
    const meta = await this.ensureMeta("");
    ws.send(JSON.stringify(await this.buildSnapshot(meta)));
  }

  private broadcast(frame: string): void {
    for (const sock of this.ctx.getWebSockets()) {
      try {
        sock.send(frame);
      } catch {
        // socket closing; ignore
      }
    }
  }

  private async ackEvent(
    meta: RoomMeta,
    payload: {
      actionId: string;
      accepted: boolean;
      steps: number;
      currentPageId: number;
      stateVersion: number;
      elapsedMs?: number;
    },
  ): Promise<ServerMessage> {
    meta.seq += 1;
    await this.ctx.storage.put("meta", meta);
    return {
      type: "NAVIGATION_ACK",
      protocolVersion: 1,
      matchId: meta.roomId,
      sequenceNumber: meta.seq,
      payload,
    };
  }

  private async errorEvent(
    meta: RoomMeta,
    code: string,
    message: string,
    position?: { currentPageId: number; steps: number },
  ): Promise<ServerMessage> {
    meta.seq += 1;
    await this.ctx.storage.put("meta", meta);
    return {
      type: "ERROR",
      protocolVersion: 1,
      matchId: meta.roomId,
      sequenceNumber: meta.seq,
      payload: { code, message, ...(position ?? {}) },
    };
  }

  private async sendError(ws: WebSocket, code: string, message: string): Promise<void> {
    const meta = await this.ensureMeta("");
    ws.send(JSON.stringify(await this.errorEvent(meta, code, message)));
  }
}
