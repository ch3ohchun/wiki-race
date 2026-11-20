import type { Env } from "./env";

export const SESSION_COOKIE = "wr_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface User {
  id: string;
  displayName: string;
  locale: string;
  isGuest: boolean;
  createdAt: number;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** 256-bit random session token (never stored in plaintext). */
function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

/** SHA-256 of the token — only this is persisted (PRD §2, §9.3). */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return toHex(new Uint8Array(digest));
}

function guestName(): string {
  const n = new Uint16Array(1);
  crypto.getRandomValues(n);
  return `Guest${1000 + ((n[0] ?? 0) % 9000)}`;
}

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key !== "") out[key] = decodeURIComponent(part.slice(eq + 1).trim());
  }
  return out;
}

export function buildSessionCookie(token: string, maxAgeMs = SESSION_TTL_MS): string {
  const maxAge = Math.floor(maxAgeMs / 1000);
  return `${SESSION_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

export interface GuestSession {
  user: User;
  token: string;
  setCookie: string;
}

/** Create a guest user + session row, returning the raw token and Set-Cookie. */
export async function createGuestSession(
  env: Env,
  now: number,
  displayName?: string,
): Promise<GuestSession> {
  const user: User = {
    id: crypto.randomUUID(),
    displayName: displayName ?? guestName(),
    locale: "en",
    isGuest: true,
    createdAt: now,
  };
  const token = randomToken();
  const tokenHash = await hashToken(token);
  const expiresAt = now + SESSION_TTL_MS;

  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO users (id, display_name, locale, is_guest, created_at) VALUES (?,?,?,?,?)",
    ).bind(user.id, user.displayName, user.locale, 1, now),
    env.DB.prepare(
      "INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?,?,?,?,?)",
    ).bind(crypto.randomUUID(), user.id, tokenHash, expiresAt, now),
  ]);

  return { user, token, setCookie: buildSessionCookie(token) };
}

interface SessionRow {
  id: string;
  display_name: string;
  locale: string;
  is_guest: number;
  created_at: number;
  expires_at: number;
}

/** Resolve the authenticated user from the session cookie, or null. */
export async function resolveSession(
  env: Env,
  request: Request,
  now: number,
): Promise<User | null> {
  const token = parseCookies(request.headers.get("Cookie"))[SESSION_COOKIE];
  if (token === undefined || token === "") return null;

  const tokenHash = await hashToken(token);
  const row = await env.DB.prepare(
    `SELECT u.id, u.display_name, u.locale, u.is_guest, u.created_at, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?`,
  )
    .bind(tokenHash)
    .first<SessionRow>();

  if (row === null || row.expires_at <= now) return null;
  return {
    id: row.id,
    displayName: row.display_name,
    locale: row.locale,
    isGuest: row.is_guest === 1,
    createdAt: row.created_at,
  };
}
