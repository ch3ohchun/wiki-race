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

interface SocketAttachment {
  playerId: string;
  session: string;
}

/**
 * Authoritative room/match Durable Object. One instance per room id.
 * Prototype scope (T0.5): JOIN_ROOM, PING, and ROOM_SNAPSHOT broadcast.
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
      default:
        await this.sendError(ws, "NOT_IMPLEMENTED", `${parsed.type} is not handled yet`);
    }
  }

  async webSocketClose(): Promise<void> {
    // A player's connection status changed; refresh everyone's view.
    await this.broadcastSnapshot();
  }

  private async handleJoin(ws: WebSocket, session: string, displayName: string): Promise<void> {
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

  /** Send the current snapshot to one socket without consuming a sequence number. */
  private async sendSnapshot(ws: WebSocket): Promise<void> {
    const meta = await this.ensureMeta("");
    ws.send(JSON.stringify(await this.buildSnapshot(meta)));
  }

  private async sendError(ws: WebSocket, code: string, message: string): Promise<void> {
    const meta = await this.ensureMeta("");
    const err: ServerMessage = {
      type: "ERROR",
      protocolVersion: 1,
      matchId: meta.roomId,
      sequenceNumber: meta.seq,
      payload: { code, message },
    };
    ws.send(JSON.stringify(err));
  }
}
