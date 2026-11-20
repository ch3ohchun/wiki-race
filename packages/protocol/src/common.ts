import { z } from "zod";

/** Wire protocol version. Bumped on breaking message-shape changes. */
export const PROTOCOL_VERSION = 1 as const;

// Shared primitive schemas.
export const uuid = z.uuid();
export const sessionToken = z.string().min(1);
/** Optimistic-concurrency state version held by the authoritative room DO. */
export const stateVersion = z.number().int().nonnegative();
/** Monotonically increasing per-match server event sequence number. */
export const sequenceNumber = z.number().int().nonnegative();
/** Wikipedia page id (main namespace). */
export const pageId = z.number().int().positive();
/** Wikipedia language edition code, e.g. "en", "zh", "zh-classical", "simple". */
export const wikiLanguage = z
  .string()
  .min(2)
  .max(32)
  .regex(/^[a-z0-9-]+$/i, "invalid wiki language code");
/** Server-authoritative timestamp, epoch milliseconds. */
export const epochMs = z.number().int().nonnegative();

/**
 * Fields present on every client → server game operation (PRD §6.3).
 * `matchId` identifies the room/match Durable Object the socket is bound to.
 */
export const clientEnvelope = {
  protocolVersion: z.literal(PROTOCOL_VERSION),
  matchId: uuid,
  playerSession: sessionToken,
  actionId: uuid,
  expectedStateVersion: stateVersion,
} as const;

/** Fields present on every server → client event (PRD §6.3). */
export const serverEnvelope = {
  protocolVersion: z.literal(PROTOCOL_VERSION),
  matchId: uuid,
  sequenceNumber,
} as const;

export const roomStatus = z.enum([
  "waiting",
  "ready",
  "starting",
  "in_progress",
  "finished",
]);
export type RoomStatus = z.infer<typeof roomStatus>;

export const playerResult = z.enum(["win", "lose", "draw", "dnf"]);
export type PlayerResult = z.infer<typeof playerResult>;

/** Per-player view shared in snapshots (never leaks the full navigation path). */
export const playerSummary = z.object({
  playerId: uuid,
  displayName: z.string().min(1).max(40),
  ready: z.boolean(),
  connected: z.boolean(),
  steps: z.number().int().nonnegative(),
  currentPageId: pageId.nullable(),
});
export type PlayerSummary = z.infer<typeof playerSummary>;
