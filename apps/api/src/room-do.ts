import {
  type ArticleLinks,
  LinkSnapshot,
  type NavigateCommand,
  type PlayerProgress,
  applyMove,
  initialProgress,
} from "@wikirace/game-core";
import { parseClientMessage } from "@wikirace/protocol";
import type { PlayerSummary, RoomStatus, ServerMessage } from "@wikirace/protocol";
import type { Env } from "./env";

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
  /** Optimistic-concurrency version, bumped on every authoritative change. */
  stateVersion: number;
  /** Monotonic server event sequence number (for resume). */
  seq: number;
}

/** Frozen per-match configuration + legal link graph (PRD §4.4). */
interface MatchConfig {
  startPageId: number;
  targetPageId: number;
  rulesetVersion: string;
  wikiLanguage: string;
  links: ArticleLinks[];
  startedAt: number;
}

interface SocketAttachment {
  playerId: string;
  session: string;
}

/**
 * Authoritative room/match Durable Object. One instance per room id.
 * All navigation is validated against the match's frozen link snapshot and
 * persisted before acknowledgement, so state survives DO restarts.
 */
export class RoomDO {
  // `env` (D1/KV bindings) is wired in later tasks; accepted but not yet stored.
  constructor(
    private readonly ctx: DurableObjectState,
    _env: Env,
  ) {}

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }
    const roomId = new URL(request.url).pathname.split("/")[1] ?? "";
    await this.ensureMeta(roomId);

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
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
        await this.handleJoin(ws, parsed.playerSession, parsed.payload.displayName);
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
        const response = await this.handleNavigate(attachment.session, {
          actionId: parsed.actionId,
          fromPageId: parsed.payload.fromPageId,
          toPageId: parsed.payload.toPageId,
          serverTime: Date.now(),
        });
        ws.send(JSON.stringify(response));
        break;
      }
      default:
        await this.sendError(ws, "NOT_IMPLEMENTED", `${parsed.type} is not handled yet`);
    }
  }

  async webSocketClose(): Promise<void> {
    await this.broadcastSnapshot();
  }

  // ---- Match lifecycle (driven by match orchestration in later tasks) ----

  /** Freeze a match with its start/target and legal link snapshot. */
  async startMatch(config: MatchConfig): Promise<void> {
    const meta = await this.ensureMeta("");
    meta.status = "in_progress";
    meta.stateVersion += 1;
    await this.ctx.storage.put("meta", meta);
    await this.ctx.storage.put("match", config);

    const players = await this.loadPlayers();
    const progress: Record<string, PlayerProgress> = {};
    for (const record of Object.values(players)) {
      progress[record.playerId] = initialProgress(config.startPageId);
      record.currentPageId = config.startPageId;
      record.steps = 0;
    }
    await this.ctx.storage.put("progress", progress);
    await this.ctx.storage.put("players", players);
  }

  /** Create or return a player record for a session (no socket required). */
  async ensurePlayer(session: string, displayName: string): Promise<PlayerRecord> {
    const players = await this.loadPlayers();
    let record = players[session];
    if (!record) {
      record = {
        playerId: crypto.randomUUID(),
        displayName,
        ready: false,
        steps: 0,
        currentPageId: null,
      };
      players[session] = record;
    } else {
      record.displayName = displayName;
    }
    await this.ctx.storage.put("players", players);
    return record;
  }

  /**
   * Validate and apply a navigation. Returns NAVIGATION_ACK on success (or a
   * harmless duplicate), ERROR on an illegal/out-of-sync/finished move.
   * State is persisted before the ACK is returned.
   */
  async handleNavigate(session: string, command: NavigateCommand): Promise<ServerMessage> {
    const meta = await this.ensureMeta("");
    const match = await this.ctx.storage.get<MatchConfig>("match");
    if (match === undefined || meta.status !== "in_progress") {
      return this.errorEvent(meta, "NO_MATCH", "No match in progress");
    }

    const players = await this.loadPlayers();
    const record = players[session];
    if (!record) {
      return this.errorEvent(meta, "NOT_JOINED", "Player has not joined this room");
    }

    const progressMap =
      (await this.ctx.storage.get<Record<string, PlayerProgress>>("progress")) ?? {};
    const progress = progressMap[record.playerId] ?? initialProgress(match.startPageId);
    const snapshot = new LinkSnapshot(match.links);
    const result = applyMove(progress, command, snapshot, match.targetPageId);

    if (!result.accepted) {
      const reason = result.rejection ?? "rejected";
      return this.errorEvent(meta, `NAV_${reason.toUpperCase()}`, `Navigation rejected (${reason})`);
    }

    // A genuinely new move (not a duplicate) mutates and persists state.
    if (result.rejection === null) {
      progressMap[record.playerId] = result.progress;
      await this.ctx.storage.put("progress", progressMap);
      record.steps = result.progress.steps;
      record.currentPageId = result.progress.currentPageId;
      players[session] = record;
      await this.ctx.storage.put("players", players);
      meta.stateVersion += 1;
    }

    return this.ackEvent(meta, {
      actionId: command.actionId,
      accepted: true,
      steps: result.progress.steps,
      currentPageId: result.progress.currentPageId,
      stateVersion: meta.stateVersion,
    });
  }

  async getProgress(session: string): Promise<PlayerProgress | null> {
    const players = await this.loadPlayers();
    const record = players[session];
    if (!record) return null;
    const progressMap =
      (await this.ctx.storage.get<Record<string, PlayerProgress>>("progress")) ?? {};
    return progressMap[record.playerId] ?? null;
  }

  // ---- Internals ----

  private async handleJoin(ws: WebSocket, session: string, displayName: string): Promise<void> {
    const record = await this.ensurePlayer(session, displayName);
    const attachment: SocketAttachment = { playerId: record.playerId, session };
    ws.serializeAttachment(attachment);
    await this.broadcastSnapshot();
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

    const frame = JSON.stringify(await this.buildSnapshot(meta));
    for (const sock of this.ctx.getWebSockets()) {
      try {
        sock.send(frame);
      } catch {
        // socket closing; ignore
      }
    }
  }

  private async sendSnapshot(ws: WebSocket): Promise<void> {
    const meta = await this.ensureMeta("");
    ws.send(JSON.stringify(await this.buildSnapshot(meta)));
  }

  private async ackEvent(
    meta: RoomMeta,
    payload: {
      actionId: string;
      accepted: boolean;
      steps: number;
      currentPageId: number;
      stateVersion: number;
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
  ): Promise<ServerMessage> {
    meta.seq += 1;
    await this.ctx.storage.put("meta", meta);
    return {
      type: "ERROR",
      protocolVersion: 1,
      matchId: meta.roomId,
      sequenceNumber: meta.seq,
      payload: { code, message },
    };
  }

  private async sendError(ws: WebSocket, code: string, message: string): Promise<void> {
    const meta = await this.ensureMeta("");
    ws.send(JSON.stringify(await this.errorEvent(meta, code, message)));
  }
}
