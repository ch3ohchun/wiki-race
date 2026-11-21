import { pickTwoDistinct, poolFor } from "./content";
import type { Env } from "./env";
import { LIVE_RULESET_VERSION } from "./live";
import { resolvePairCached } from "./title-cache";

interface LiveChallenge {
  startPageId: number;
  targetPageId: number;
  wikiLanguage: string;
  rulesetVersion: string;
  links: never[];
  live: true;
}

/** Wait before offering Ghost/Solo fallback. */
const TIMEOUT_MS = 30_000;
/** Abandoned queue entries / stale results are cleaned up after this. */
const EXPIRY_MS = 120_000;
/**
 * A queued player is only matchable if they were seen (joined or polled) this
 * recently. The client polls every ~1.5s, so a player who closed the tab stops
 * being offered as an opponent within seconds instead of after EXPIRY_MS —
 * otherwise the next player lands in a room with nobody in it.
 */
const STALE_MS = 6_000;
const ROOM_TTL_MS = 2 * 60 * 60 * 1000;

interface QueueEntry {
  ticket: string;
  userId: string;
  displayName: string;
  joinedAt: number;
}

interface MatchResult {
  roomId: string;
  createdAt: number;
}

export type JoinResult =
  | { status: "matched"; ticket: string; roomId: string }
  | { status: "waiting"; ticket: string };

export type PollResult =
  | { status: "matched"; roomId: string }
  | { status: "waiting" }
  | { status: "timeout"; fallback: ["ghost", "solo"] }
  | { status: "expired" };

/**
 * Singleton public matchmaking queue. One queue per Wikipedia language. Pairs
 * only real queued players (never bots disguised as humans, PRD §3.3); on a long
 * wait it offers a Ghost/Solo fallback instead.
 */
export class MatchmakerDO {
  /**
   * ticket → last time that player polled. In-memory on purpose: it only has to
   * outlive the few seconds between polls, and an actively-polled DO stays alive.
   * After an eviction the map is empty and entries fall back to `joinedAt`.
   */
  private readonly lastSeen = new Map<string, number>();

  /** Injectable for tests; production creates a public RoomDO. */
  private roomFactory: ((language: string) => Promise<string>) | null = null;

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly env: Env,
  ) {}

  setRoomFactory(factory: (language: string) => Promise<string>): void {
    this.roomFactory = factory;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const body = (await request.json().catch(() => ({}))) as {
      language?: string;
      userId?: string;
      displayName?: string;
      ticket?: string;
    };
    const now = Date.now();

    if (url.pathname.endsWith("/join")) {
      return Response.json(
        await this.join(body.language ?? "en", body.userId ?? "", body.displayName ?? "Player", now),
      );
    }
    if (url.pathname.endsWith("/poll")) {
      return Response.json(await this.poll(body.ticket ?? "", now));
    }
    if (url.pathname.endsWith("/cancel")) {
      await this.cancel(body.ticket ?? "");
      return Response.json({ ok: true });
    }
    return new Response("Not Found", { status: 404 });
  }

  async join(
    language: string,
    userId: string,
    displayName: string,
    now: number,
  ): Promise<JoinResult> {
    await this.cleanup(now);
    const queues = await this.loadQueues();

    // Duplicate-join protection: one queue entry per user.
    const existing = this.findUserTicket(queues, userId);
    if (existing !== null) {
      this.lastSeen.set(existing, now); // a re-join counts as being present
      return { status: "waiting", ticket: existing };
    }

    // Drop players who stopped polling (closed the tab) so nobody is matched to a ghost.
    const queue = (queues[language] ?? []).filter((e) => this.isFresh(e, now));
    const opponent = queue.find((e) => e.userId !== userId);
    if (opponent !== undefined) {
      queues[language] = queue.filter((e) => e.ticket !== opponent.ticket);
      await this.ctx.storage.put("queues", queues);

      const roomId = await this.createRoom(language);
      const ticket = crypto.randomUUID();
      const results = await this.loadResults();
      results[opponent.ticket] = { roomId, createdAt: now };
      results[ticket] = { roomId, createdAt: now };
      await this.ctx.storage.put("results", results);
      return { status: "matched", ticket, roomId };
    }

    const ticket = crypto.randomUUID();
    queue.push({ ticket, userId, displayName, joinedAt: now });
    this.lastSeen.set(ticket, now);
    queues[language] = queue;
    await this.ctx.storage.put("queues", queues);
    return { status: "waiting", ticket };
  }

  async poll(ticket: string, now: number): Promise<PollResult> {
    await this.cleanup(now);
    const results = await this.loadResults();
    const matched = results[ticket];
    if (matched !== undefined) {
      return { status: "matched", roomId: matched.roomId };
    }

    const queues = await this.loadQueues();
    const entry = this.findEntry(queues, ticket);
    if (entry === null) {
      return { status: "expired" };
    }
    this.lastSeen.set(ticket, now);
    if (now - entry.joinedAt > TIMEOUT_MS) {
      this.removeTicket(queues, ticket);
      await this.ctx.storage.put("queues", queues);
      return { status: "timeout", fallback: ["ghost", "solo"] };
    }
    return { status: "waiting" };
  }

  async cancel(ticket: string): Promise<void> {
    const queues = await this.loadQueues();
    this.removeTicket(queues, ticket);
    await this.ctx.storage.put("queues", queues);
  }

  // ---- internals ----

  private async loadQueues(): Promise<Record<string, QueueEntry[]>> {
    return (await this.ctx.storage.get<Record<string, QueueEntry[]>>("queues")) ?? {};
  }

  private async loadResults(): Promise<Record<string, MatchResult>> {
    return (await this.ctx.storage.get<Record<string, MatchResult>>("results")) ?? {};
  }

  private isFresh(entry: QueueEntry, now: number): boolean {
    return now - (this.lastSeen.get(entry.ticket) ?? entry.joinedAt) <= STALE_MS;
  }

  private findUserTicket(queues: Record<string, QueueEntry[]>, userId: string): string | null {
    for (const queue of Object.values(queues)) {
      const found = queue.find((e) => e.userId === userId);
      if (found !== undefined) return found.ticket;
    }
    return null;
  }

  private findEntry(queues: Record<string, QueueEntry[]>, ticket: string): QueueEntry | null {
    for (const queue of Object.values(queues)) {
      const found = queue.find((e) => e.ticket === ticket);
      if (found !== undefined) return found;
    }
    return null;
  }

  private removeTicket(queues: Record<string, QueueEntry[]>, ticket: string): void {
    for (const language of Object.keys(queues)) {
      queues[language] = (queues[language] ?? []).filter((e) => e.ticket !== ticket);
    }
  }

  private async cleanup(now: number): Promise<void> {
    const queues = await this.loadQueues();
    let changed = false;
    for (const language of Object.keys(queues)) {
      const kept = (queues[language] ?? []).filter((e) => now - e.joinedAt <= EXPIRY_MS);
      if (kept.length !== (queues[language] ?? []).length) {
        queues[language] = kept;
        changed = true;
      }
    }
    if (changed) await this.ctx.storage.put("queues", queues);

    // Forget presence for tickets no longer queued (matched, cancelled, expired),
    // so this long-lived singleton's map stays the size of the queue.
    const queued = new Set(Object.values(queues).flatMap((q) => q.map((e) => e.ticket)));
    for (const ticket of this.lastSeen.keys()) {
      if (!queued.has(ticket)) this.lastSeen.delete(ticket);
    }

    const results = await this.loadResults();
    let resultsChanged = false;
    for (const [ticket, result] of Object.entries(results)) {
      if (now - result.createdAt > EXPIRY_MS) {
        delete results[ticket];
        resultsChanged = true;
      }
    }
    if (resultsChanged) await this.ctx.storage.put("results", results);
  }

  private async createRoom(language: string): Promise<string> {
    if (this.roomFactory !== null) return this.roomFactory(language);

    const challenge = await this.buildLiveChallenge(language);
    if (challenge === null) {
      throw new Error(`could not build a live challenge for "${language}"`);
    }

    const roomId = crypto.randomUUID();
    const now = Date.now();
    const expiresAt = now + ROOM_TTL_MS;

    // A D1 rooms row so match settlement's room_id FK holds. No real invite code
    // for public rooms; the hash column just needs to be unique.
    await this.env.DB.prepare(
      "INSERT INTO rooms (id, invite_code_hash, room_type, host_user_id, status, created_at, expires_at) VALUES (?,?,?,?,?,?,?)",
    )
      .bind(roomId, `public:${roomId}`, "quick", null, "open", now, expiresAt)
      .run();

    const stub = this.env.ROOM.get(this.env.ROOM.idFromName(roomId));
    await stub.fetch(
      new Request(`https://room/${roomId}/init`, {
        method: "POST",
        body: JSON.stringify({
          inviteCodeHash: "", // public room: no invite required to join
          hostUserId: null,
          roomType: "quick",
          expiresAt,
          challenge,
        }),
      }),
    );
    return roomId;
  }

  /** Two random real articles → a live challenge (lazy link loading). */
  private async buildLiveChallenge(language: string): Promise<LiveChallenge | null> {
    const pool = poolFor(language);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const [startTitle, targetTitle] = pickTwoDistinct(pool, Math.random);
      const pair = await resolvePairCached(this.env, language, startTitle, targetTitle);
      if (pair !== null) {
        return {
          startPageId: pair.startPageId,
          targetPageId: pair.targetPageId,
          wikiLanguage: language,
          rulesetVersion: LIVE_RULESET_VERSION,
          links: [],
          live: true,
        };
      }
    }
    return null;
  }
}
