/** Minimal client-side helpers for the 2-player (Quick Match) WebSocket flow. */

export interface PlayerSummary {
  playerId: string;
  displayName: string;
  steps: number;
  currentPageId: number | null;
  connected: boolean;
  ready: boolean;
}

export interface ServerFrame {
  type: string;
  payload: Record<string, unknown>;
  sequenceNumber?: number;
}

/** Build a protocol client → server frame (envelope + payload). */
export function buildFrame(type: string, session: string, payload: unknown): string {
  return JSON.stringify({
    type,
    protocolVersion: 1,
    // The server routes by the room URL; the envelope matchId is cosmetic but
    // must be a valid uuid to pass protocol validation.
    matchId: crypto.randomUUID(),
    playerSession: session,
    actionId: crypto.randomUUID(),
    expectedStateVersion: 0,
    payload,
  });
}

/** The opponent in a 2-player snapshot = the player that isn't me (unique name). */
export function findOpponent(
  players: PlayerSummary[],
  myDisplayName: string,
): PlayerSummary | null {
  return players.find((p) => p.displayName !== myDisplayName) ?? null;
}

/** My own summary in the snapshot (matched by the unique display name I sent). */
export function findSelf(players: PlayerSummary[], myDisplayName: string): PlayerSummary | null {
  return players.find((p) => p.displayName === myDisplayName) ?? null;
}

/** WebSocket URL for a room, same-origin (wss on https). */
export function roomSocketUrl(roomId: string): string {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/rooms/${roomId}/connect`;
}

/** A short unique display name so a player can identify itself in the snapshot. */
export function uniqueRacerName(): string {
  const n = Math.floor(Math.random() * 0x10000)
    .toString(16)
    .padStart(4, "0");
  return `Racer-${n}`;
}
