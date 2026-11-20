import type { Env } from "./env";

/** The full funnel event set (PRD §5.3). */
export const EVENT_TYPES = [
  "challenge_viewed",
  "challenge_started",
  "challenge_completed",
  "share_card_generated",
  // A share-button click is recorded as a click — NOT as a successful share.
  "share_action_clicked",
  "referral_link_opened",
  "referred_game_started",
  "referred_game_completed",
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

export function isEventType(value: string): value is EventType {
  return (EVENT_TYPES as readonly string[]).includes(value);
}

export interface AnalyticsEvent {
  type: EventType;
  sessionId?: string | null;
  /** Links a referral chain (opened → started → completed). */
  referralId?: string | null;
  properties?: Record<string, unknown>;
}

export async function recordEvent(
  env: Env,
  event: AnalyticsEvent,
  now = Date.now(),
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO analytics_events (id, event_type, session_id, referral_id, properties, created_at) VALUES (?,?,?,?,?,?)",
  )
    .bind(
      crypto.randomUUID(),
      event.type,
      event.sessionId ?? null,
      event.referralId ?? null,
      event.properties === undefined ? null : JSON.stringify(event.properties),
      now,
    )
    .run();
}

/** Ordered event types recorded against a referral id (for chain analysis). */
export async function getReferralChain(env: Env, referralId: string): Promise<EventType[]> {
  const { results } = await env.DB.prepare(
    "SELECT event_type FROM analytics_events WHERE referral_id = ? ORDER BY created_at ASC, id ASC",
  )
    .bind(referralId)
    .all<{ event_type: string }>();
  return results.map((r) => r.event_type as EventType);
}
