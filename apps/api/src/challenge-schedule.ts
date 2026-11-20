import type { ChallengeDefinition } from "./challenges";

/**
 * Authored daily challenges, keyed by UTC date (YYYY-MM-DD). Content is curated
 * by ops ahead of time; the cron publishes whatever is scheduled for the day.
 * Empty until challenges are authored — the publish pipeline is wired and tested
 * independently via `publishDailyChallenge`.
 */
const SCHEDULE: Record<string, ChallengeDefinition> = {};

export function getScheduledChallenge(date: string): ChallengeDefinition | null {
  return SCHEDULE[date] ?? null;
}
