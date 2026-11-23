import { describe, expect, it } from "vitest";
import { parseServerMessage, serverMessage } from "./server";

const M = "11111111-1111-4111-8111-111111111111";
const PID = "33333333-3333-4333-8333-333333333333";
const AID = "22222222-2222-4222-8222-222222222222";
const senv = { protocolVersion: 1, matchId: M, sequenceNumber: 7 };

const snapshotPayload = {
  status: "waiting",
  stateVersion: 2,
  players: [
    {
      playerId: PID,
      displayName: "Bob",
      ready: false,
      connected: true,
      steps: 0,
      currentPageId: null,
    },
  ],
};

const valid: Record<string, Record<string, unknown>> = {
  ROOM_SNAPSHOT: { type: "ROOM_SNAPSHOT", ...senv, payload: snapshotPayload },
  PLAYER_JOINED: { type: "PLAYER_JOINED", ...senv, payload: { playerId: PID, displayName: "Bob" } },
  PLAYER_READY: { type: "PLAYER_READY", ...senv, payload: { playerId: PID, ready: true } },
  MATCH_STARTED: {
    type: "MATCH_STARTED",
    ...senv,
    payload: {
      startPageId: 100,
      targetPageId: 200,
      wikiLanguage: "zh",
      rulesetVersion: "v1",
      startedAt: 1700000000000,
    },
  },
  NAVIGATION_ACK: {
    type: "NAVIGATION_ACK",
    ...senv,
    payload: { actionId: AID, accepted: true, steps: 1, currentPageId: 150, stateVersion: 3 },
  },
  PLAYER_PROGRESS: {
    type: "PLAYER_PROGRESS",
    ...senv,
    payload: { playerId: PID, steps: 2, currentPageId: 150 },
  },
  PLAYER_DISCONNECTED: { type: "PLAYER_DISCONNECTED", ...senv, payload: { playerId: PID } },
  PLAYER_RECONNECTED: { type: "PLAYER_RECONNECTED", ...senv, payload: { playerId: PID } },
  MATCH_FINISHED: {
    type: "MATCH_FINISHED",
    ...senv,
    payload: {
      finishedAt: 1700000005000,
      results: [{ playerId: PID, steps: 3, elapsedMs: 5000, result: "win", rank: 1 }],
    },
  },
  ERROR: { type: "ERROR", ...senv, payload: { code: "ROOM_FULL", message: "Room is full" } },
};

describe("serverMessage — valid", () => {
  for (const [name, msg] of Object.entries(valid)) {
    it(`accepts ${name}`, () => {
      expect(serverMessage.safeParse(msg).success).toBe(true);
    });
  }
});

describe("serverMessage — invalid", () => {
  it("rejects a missing sequenceNumber (envelope requirement)", () => {
    const msg = {
      type: "PLAYER_JOINED",
      protocolVersion: 1,
      matchId: M,
      payload: { playerId: PID, displayName: "Bob" },
    };
    expect(serverMessage.safeParse(msg).success).toBe(false);
  });

  it("rejects a bad room status enum", () => {
    const msg = { ...valid.ROOM_SNAPSHOT, payload: { ...snapshotPayload, status: "???" } };
    expect(serverMessage.safeParse(msg).success).toBe(false);
  });

  it("rejects a bad player result enum", () => {
    const msg = {
      type: "MATCH_FINISHED",
      ...senv,
      payload: {
        finishedAt: 1,
        results: [{ playerId: PID, steps: 1, elapsedMs: 1, result: "victory", rank: 1 }],
      },
    };
    expect(serverMessage.safeParse(msg).success).toBe(false);
  });

  it("rejects an unknown type", () => {
    expect(serverMessage.safeParse({ ...valid.ERROR, type: "WAT" }).success).toBe(false);
  });

  it("rejects a fractional sequenceNumber", () => {
    expect(serverMessage.safeParse({ ...valid.ERROR, sequenceNumber: 1.2 }).success).toBe(false);
  });

  it("parseServerMessage throws on invalid input", () => {
    expect(() => parseServerMessage({ type: "ERROR" })).toThrow();
  });

  it("parseServerMessage returns a typed message", () => {
    const m = parseServerMessage(valid.NAVIGATION_ACK);
    expect(m.type).toBe("NAVIGATION_ACK");
  });

  it("carries the official time on the move that finished the race", () => {
    const ack = (elapsedMs: number) => ({
      type: "NAVIGATION_ACK",
      ...senv,
      payload: { actionId: AID, accepted: true, steps: 3, currentPageId: 150, stateVersion: 4, elapsedMs },
    });
    const m = parseServerMessage(ack(70_612));
    expect(m.type === "NAVIGATION_ACK" && m.payload.elapsedMs).toBe(70_612);
    expect(() => parseServerMessage(ack(-1))).toThrow();
  });
});
