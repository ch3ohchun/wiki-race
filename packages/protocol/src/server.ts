import { z } from "zod";
import {
  epochMs,
  pageId,
  playerResult,
  playerSummary,
  roomStatus,
  serverEnvelope,
  stateVersion,
  uuid,
  wikiLanguage,
} from "./common";

export const roomSnapshotMessage = z.object({
  type: z.literal("ROOM_SNAPSHOT"),
  ...serverEnvelope,
  payload: z.object({
    status: roomStatus,
    stateVersion,
    players: z.array(playerSummary),
  }),
});

export const playerJoinedMessage = z.object({
  type: z.literal("PLAYER_JOINED"),
  ...serverEnvelope,
  payload: z.object({
    playerId: uuid,
    displayName: z.string().min(1).max(40),
  }),
});

export const playerReadyMessage = z.object({
  type: z.literal("PLAYER_READY"),
  ...serverEnvelope,
  payload: z.object({
    playerId: uuid,
    ready: z.boolean(),
  }),
});

export const matchStartedMessage = z.object({
  type: z.literal("MATCH_STARTED"),
  ...serverEnvelope,
  payload: z.object({
    startPageId: pageId,
    targetPageId: pageId,
    wikiLanguage,
    rulesetVersion: z.string().min(1),
    startedAt: epochMs,
  }),
});

export const navigationAckMessage = z.object({
  type: z.literal("NAVIGATION_ACK"),
  ...serverEnvelope,
  payload: z.object({
    actionId: uuid,
    accepted: z.boolean(),
    steps: z.number().int().nonnegative(),
    currentPageId: pageId,
    stateVersion,
    reason: z.string().optional(),
    /** On the move that reached the target: the official time, as the rankings record it. */
    elapsedMs: z.number().int().nonnegative().optional(),
  }),
});

export const playerProgressMessage = z.object({
  type: z.literal("PLAYER_PROGRESS"),
  ...serverEnvelope,
  payload: z.object({
    playerId: uuid,
    steps: z.number().int().nonnegative(),
    currentPageId: pageId,
  }),
});

export const playerDisconnectedMessage = z.object({
  type: z.literal("PLAYER_DISCONNECTED"),
  ...serverEnvelope,
  payload: z.object({ playerId: uuid }),
});

export const playerReconnectedMessage = z.object({
  type: z.literal("PLAYER_RECONNECTED"),
  ...serverEnvelope,
  payload: z.object({ playerId: uuid }),
});

export const matchFinishedMessage = z.object({
  type: z.literal("MATCH_FINISHED"),
  ...serverEnvelope,
  payload: z.object({
    finishedAt: epochMs,
    results: z.array(
      z.object({
        playerId: uuid,
        steps: z.number().int().nonnegative(),
        elapsedMs: z.number().int().nonnegative(),
        result: playerResult,
        rank: z.number().int().positive(),
      }),
    ),
  }),
});

export const errorMessage = z.object({
  type: z.literal("ERROR"),
  ...serverEnvelope,
  payload: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    /** On a rejected move: where the server has the player (to resync a stale client). */
    currentPageId: pageId.optional(),
    steps: z.number().int().nonnegative().optional(),
  }),
});

export const serverMessage = z.discriminatedUnion("type", [
  roomSnapshotMessage,
  playerJoinedMessage,
  playerReadyMessage,
  matchStartedMessage,
  navigationAckMessage,
  playerProgressMessage,
  playerDisconnectedMessage,
  playerReconnectedMessage,
  matchFinishedMessage,
  errorMessage,
]);

export type RoomSnapshotMessage = z.infer<typeof roomSnapshotMessage>;
export type PlayerJoinedMessage = z.infer<typeof playerJoinedMessage>;
export type PlayerReadyMessage = z.infer<typeof playerReadyMessage>;
export type MatchStartedMessage = z.infer<typeof matchStartedMessage>;
export type NavigationAckMessage = z.infer<typeof navigationAckMessage>;
export type PlayerProgressMessage = z.infer<typeof playerProgressMessage>;
export type PlayerDisconnectedMessage = z.infer<typeof playerDisconnectedMessage>;
export type PlayerReconnectedMessage = z.infer<typeof playerReconnectedMessage>;
export type MatchFinishedMessage = z.infer<typeof matchFinishedMessage>;
export type ErrorMessage = z.infer<typeof errorMessage>;
export type ServerMessage = z.infer<typeof serverMessage>;
export type ServerMessageType = ServerMessage["type"];

/** Parse an untrusted server frame; throws on invalid input. */
export function parseServerMessage(input: unknown): ServerMessage {
  return serverMessage.parse(input);
}
