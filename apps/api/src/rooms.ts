import type { Env } from "./env";

export const ROOM_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

// Unambiguous base32-ish alphabet (no 0/O/1/I/L).
const INVITE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const INVITE_LENGTH = 8;

/** Unguessable invite code (8 chars ≈ 40 bits). Never stored in plaintext. */
export function generateInviteCode(): string {
  const bytes = new Uint8Array(INVITE_LENGTH);
  crypto.getRandomValues(bytes);
  let code = "";
  for (const b of bytes) {
    code += INVITE_ALPHABET[b % INVITE_ALPHABET.length];
  }
  return code;
}

export async function hashInviteCode(code: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(code.trim().toUpperCase()),
  );
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface CreatedRoom {
  roomId: string;
  inviteCode: string;
  inviteCodeHash: string;
  expiresAt: number;
}

export async function createRoom(
  env: Env,
  now: number,
  hostUserId: string | null,
  roomType = "friend",
): Promise<CreatedRoom> {
  const roomId = crypto.randomUUID();
  const inviteCode = generateInviteCode();
  const inviteCodeHash = await hashInviteCode(inviteCode);
  const expiresAt = now + ROOM_TTL_MS;

  await env.DB.prepare(
    "INSERT INTO rooms (id, invite_code_hash, room_type, host_user_id, status, created_at, expires_at) VALUES (?,?,?,?,?,?,?)",
  )
    .bind(roomId, inviteCodeHash, roomType, hostUserId, "open", now, expiresAt)
    .run();

  return { roomId, inviteCode, inviteCodeHash, expiresAt };
}

/** Resolve an invite code to an open, unexpired room id, or null. */
export async function resolveRoomByInvite(
  env: Env,
  inviteCode: string,
  now: number,
): Promise<string | null> {
  const hash = await hashInviteCode(inviteCode);
  const row = await env.DB.prepare(
    "SELECT id, expires_at, status FROM rooms WHERE invite_code_hash = ?",
  )
    .bind(hash)
    .first<{ id: string; expires_at: number; status: string }>();

  if (row === null || row.expires_at <= now || row.status !== "open") return null;
  return row.id;
}

/** Mark expired open rooms as expired. Returns the number cleaned up. */
export async function cleanupExpiredRooms(env: Env, now: number): Promise<number> {
  const result = await env.DB.prepare(
    "UPDATE rooms SET status = 'expired' WHERE expires_at <= ? AND status = 'open'",
  )
    .bind(now)
    .run();
  return result.meta.changes ?? 0;
}
