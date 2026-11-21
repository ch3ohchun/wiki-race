import { describe, expect, it } from "vitest";
import {
  type PlayerSummary,
  buildFrame,
  findOpponent,
  findSelf,
  uniqueRacerName,
} from "./match-socket";

function player(playerId: string, displayName: string, steps = 0): PlayerSummary {
  return { playerId, displayName, steps, currentPageId: null, connected: true, ready: true };
}

describe("match-socket helpers", () => {
  it("buildFrame produces a valid protocol envelope with the payload", () => {
    const frame = JSON.parse(buildFrame("NAVIGATE", "sess-1", { fromPageId: 1, toTitle: "A" }));
    expect(frame.type).toBe("NAVIGATE");
    expect(frame.protocolVersion).toBe(1);
    expect(frame.playerSession).toBe("sess-1");
    expect(typeof frame.matchId).toBe("string");
    expect(typeof frame.actionId).toBe("string");
    expect(frame.payload).toEqual({ fromPageId: 1, toTitle: "A" });
  });

  it("identifies self and opponent in a two-player snapshot by unique name", () => {
    const players = [player("p-me", "Racer-aaaa", 3), player("p-opp", "Racer-bbbb", 5)];
    expect(findSelf(players, "Racer-aaaa")?.playerId).toBe("p-me");
    expect(findOpponent(players, "Racer-aaaa")?.playerId).toBe("p-opp");
    expect(findOpponent(players, "Racer-bbbb")?.playerId).toBe("p-me");
  });

  it("uniqueRacerName produces a Racer-prefixed tag", () => {
    expect(uniqueRacerName()).toMatch(/^Racer-[0-9a-f]{4}$/);
  });
});
