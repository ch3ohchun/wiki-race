import { SELF, env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  EVENT_TYPES,
  getReferralChain,
  isEventType,
  recordEvent,
} from "../src/analytics";

async function countOfType(type: string): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS c FROM analytics_events WHERE event_type = ?",
  )
    .bind(type)
    .first<{ c: number }>();
  return row?.c ?? 0;
}

describe("analytics events", () => {
  it("records all eight §5.3 event types", async () => {
    for (const type of EVENT_TYPES) {
      await recordEvent(env, { type });
    }
    for (const type of EVENT_TYPES) {
      expect(await countOfType(type)).toBeGreaterThanOrEqual(1);
    }
    expect(EVENT_TYPES).toHaveLength(8);
  });

  it("chains a referral funnel opened → started → completed", async () => {
    const referralId = crypto.randomUUID();
    await recordEvent(env, { type: "referral_link_opened", referralId }, 1000);
    await recordEvent(env, { type: "referred_game_started", referralId }, 2000);
    await recordEvent(env, { type: "referred_game_completed", referralId }, 3000);

    expect(await getReferralChain(env, referralId)).toEqual([
      "referral_link_opened",
      "referred_game_started",
      "referred_game_completed",
    ]);
  });

  it("treats a share-button click as a click, not a share success", async () => {
    await recordEvent(env, { type: "share_action_clicked", properties: { action: "copy" } });
    // There is no "share success" event — clicking is never auto-promoted.
    expect(isEventType("share_success")).toBe(false);
    expect(isEventType("share_completed")).toBe(false);
    expect(await countOfType("share_action_clicked")).toBeGreaterThanOrEqual(1);
  });

  it("accepts a valid event over POST /api/events", async () => {
    const res = await SELF.fetch("https://wikirace.test/api/events", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "challenge_viewed", sessionId: "s1" }),
    });
    expect(res.status).toBe(200);
    expect(await countOfType("challenge_viewed")).toBeGreaterThanOrEqual(1);
  });

  it("rejects an unknown event type with 400", async () => {
    const res = await SELF.fetch("https://wikirace.test/api/events", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "bogus_event" }),
    });
    expect(res.status).toBe(400);
  });
});
