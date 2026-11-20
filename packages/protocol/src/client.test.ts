import { describe, expect, it } from "vitest";
import { clientMessage, parseClientMessage } from "./client";

const M = "11111111-1111-4111-8111-111111111111";
const A = "22222222-2222-4222-8222-222222222222";
const SESSION = "sess_abc123";
const env = {
  protocolVersion: 1,
  matchId: M,
  playerSession: SESSION,
  actionId: A,
  expectedStateVersion: 3,
};

const valid: Record<string, unknown> = {
  JOIN_ROOM: {
    type: "JOIN_ROOM",
    ...env,
    payload: { inviteCode: "ABCD1234", displayName: "Alice" },
  },
  READY: { type: "READY", ...env, payload: { ready: true } },
  START_REQUEST: { type: "START_REQUEST", ...env, payload: {} },
  NAVIGATE: { type: "NAVIGATE", ...env, payload: { fromPageId: 10, toPageId: 20 } },
  RESUME: { type: "RESUME", ...env, payload: { lastSequenceNumber: 5 } },
  LEAVE_ROOM: { type: "LEAVE_ROOM", ...env, payload: {} },
  PING: {
    type: "PING",
    protocolVersion: 1,
    matchId: M,
    playerSession: SESSION,
    payload: { clientTime: 1700000000000 },
  },
};

describe("clientMessage — valid", () => {
  for (const [name, msg] of Object.entries(valid)) {
    it(`accepts ${name}`, () => {
      expect(clientMessage.safeParse(msg).success).toBe(true);
    });
  }
});

describe("clientMessage — invalid", () => {
  it("rejects an unknown type", () => {
    expect(clientMessage.safeParse({ ...(valid.READY as object), type: "NOPE" }).success).toBe(
      false,
    );
  });

  it("rejects a wrong protocol version", () => {
    expect(
      clientMessage.safeParse({ ...(valid.NAVIGATE as object), protocolVersion: 2 }).success,
    ).toBe(false);
  });

  it("rejects a non-uuid matchId", () => {
    expect(
      clientMessage.safeParse({ ...(valid.NAVIGATE as object), matchId: "not-a-uuid" }).success,
    ).toBe(false);
  });

  it("rejects a NAVIGATE missing actionId (envelope requirement)", () => {
    const msg = {
      type: "NAVIGATE",
      protocolVersion: 1,
      matchId: M,
      playerSession: SESSION,
      expectedStateVersion: 3,
      payload: { fromPageId: 1, toPageId: 2 },
    };
    expect(clientMessage.safeParse(msg).success).toBe(false);
  });

  it("rejects a non-integer page id", () => {
    expect(
      clientMessage.safeParse({
        ...(valid.NAVIGATE as object),
        payload: { fromPageId: 1.5, toPageId: 2 },
      }).success,
    ).toBe(false);
  });

  it("rejects a negative expectedStateVersion", () => {
    expect(
      clientMessage.safeParse({ ...(valid.READY as object), expectedStateVersion: -1 }).success,
    ).toBe(false);
  });

  it("parseClientMessage throws on invalid input", () => {
    expect(() => parseClientMessage({})).toThrow();
  });

  it("parseClientMessage returns a typed message", () => {
    const m = parseClientMessage(valid.NAVIGATE);
    expect(m.type).toBe("NAVIGATE");
  });
});
