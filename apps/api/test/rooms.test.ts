import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  cleanupExpiredRooms,
  createRoom,
  generateInviteCode,
  resolveRoomByInvite,
} from "../src/rooms";

describe("room invite helpers", () => {
  it("generates an 8-char unguessable invite code", () => {
    const code = generateInviteCode();
    expect(code).toMatch(/^[A-Z2-9]{8}$/);
    expect(generateInviteCode()).not.toBe(code);
  });

  it("creates a room and resolves it by invite code", async () => {
    const now = 1_000_000;
    const room = await createRoom(env, now, null);
    expect(await resolveRoomByInvite(env, room.inviteCode, now + 1000)).toBe(room.roomId);
  });

  it("returns null for an unknown invite code", async () => {
    expect(await resolveRoomByInvite(env, "ZZZZZZZZ", 1_000_000)).toBeNull();
  });

  it("stops resolving a room after it expires and is cleaned up", async () => {
    const now = 2_000_000;
    const room = await createRoom(env, now, null);
    const later = room.expiresAt + 1;
    expect(await cleanupExpiredRooms(env, later)).toBeGreaterThanOrEqual(1);
    expect(await resolveRoomByInvite(env, room.inviteCode, later)).toBeNull();
  });
});
