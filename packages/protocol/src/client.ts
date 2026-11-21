import { z } from "zod";
import {
  clientEnvelope,
  epochMs,
  pageId,
  sequenceNumber,
  sessionToken,
  uuid,
} from "./common";

export const joinRoomMessage = z.object({
  type: z.literal("JOIN_ROOM"),
  ...clientEnvelope,
  payload: z.object({
    // Empty for public (matchmade) rooms; private rooms still validate the hash.
    inviteCode: z.string(),
    displayName: z.string().min(1).max(40),
  }),
});

export const readyMessage = z.object({
  type: z.literal("READY"),
  ...clientEnvelope,
  payload: z.object({ ready: z.boolean() }),
});

export const startRequestMessage = z.object({
  type: z.literal("START_REQUEST"),
  ...clientEnvelope,
  payload: z.object({}),
});

export const navigateMessage = z.object({
  type: z.literal("NAVIGATE"),
  ...clientEnvelope,
  payload: z.object({
    fromPageId: pageId,
    // The destination is either a resolved page id or a link title the server
    // resolves (live matches). At least one is required.
    toPageId: pageId.optional(),
    toTitle: z.string().min(1).optional(),
  }),
});

export const resumeMessage = z.object({
  type: z.literal("RESUME"),
  ...clientEnvelope,
  payload: z.object({
    lastSequenceNumber: sequenceNumber,
  }),
});

export const leaveRoomMessage = z.object({
  type: z.literal("LEAVE_ROOM"),
  ...clientEnvelope,
  payload: z.object({}),
});

/** Heartbeat — lighter than a game operation, carries no action/state fields. */
export const pingMessage = z.object({
  type: z.literal("PING"),
  protocolVersion: z.literal(1),
  matchId: uuid,
  playerSession: sessionToken,
  payload: z.object({ clientTime: epochMs }),
});

export const clientMessage = z.discriminatedUnion("type", [
  joinRoomMessage,
  readyMessage,
  startRequestMessage,
  navigateMessage,
  resumeMessage,
  leaveRoomMessage,
  pingMessage,
]);

export type JoinRoomMessage = z.infer<typeof joinRoomMessage>;
export type ReadyMessage = z.infer<typeof readyMessage>;
export type StartRequestMessage = z.infer<typeof startRequestMessage>;
export type NavigateMessage = z.infer<typeof navigateMessage>;
export type ResumeMessage = z.infer<typeof resumeMessage>;
export type LeaveRoomMessage = z.infer<typeof leaveRoomMessage>;
export type PingMessage = z.infer<typeof pingMessage>;
export type ClientMessage = z.infer<typeof clientMessage>;
export type ClientMessageType = ClientMessage["type"];

/** Parse an untrusted client frame; throws on invalid input. */
export function parseClientMessage(input: unknown): ClientMessage {
  return clientMessage.parse(input);
}
