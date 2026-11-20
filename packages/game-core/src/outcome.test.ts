import { describe, expect, it } from "vitest";
import { type PlayerResult, rankPlayers, sortForLeaderboard } from "./outcome";

function finished(playerId: string, steps: number, elapsedMs: number, serverFinishedAt: number): PlayerResult {
  return { playerId, finished: true, steps, elapsedMs, serverFinishedAt };
}
function dnf(playerId: string): PlayerResult {
  return { playerId, finished: false, steps: null, elapsedMs: null, serverFinishedAt: null };
}

function outcomeOf(results: PlayerResult[], playerId: string) {
  return rankPlayers(results).find((r) => r.playerId === playerId);
}

describe("rankPlayers — win/lose determination", () => {
  it("fewer steps wins", () => {
    const results = [finished("A", 2, 5000, 5000), finished("B", 3, 1000, 1000)];
    expect(outcomeOf(results, "A")).toEqual({ playerId: "A", rank: 1, outcome: "win" });
    expect(outcomeOf(results, "B")).toEqual({ playerId: "B", rank: 2, outcome: "lose" });
  });

  it("on equal steps, shorter elapsed time wins", () => {
    const results = [finished("A", 3, 2000, 9000), finished("B", 3, 1000, 1000)];
    expect(outcomeOf(results, "B")?.outcome).toBe("win");
    expect(outcomeOf(results, "A")?.outcome).toBe("lose");
  });

  it("on equal steps and elapsed, earlier server finish wins", () => {
    const results = [finished("A", 3, 1000, 100), finished("B", 3, 1000, 200)];
    expect(outcomeOf(results, "A")?.outcome).toBe("win");
    expect(outcomeOf(results, "B")?.outcome).toBe("lose");
  });

  it("a finisher beats a non-finisher", () => {
    const results = [finished("A", 5, 9000, 9000), dnf("B")];
    expect(outcomeOf(results, "A")).toEqual({ playerId: "A", rank: 1, outcome: "win" });
    expect(outcomeOf(results, "B")).toEqual({ playerId: "B", rank: 2, outcome: "dnf" });
  });

  it("identical finishers draw at rank 1", () => {
    const results = [finished("A", 3, 1000, 100), finished("B", 3, 1000, 100)];
    expect(outcomeOf(results, "A")).toEqual({ playerId: "A", rank: 1, outcome: "draw" });
    expect(outcomeOf(results, "B")).toEqual({ playerId: "B", rank: 1, outcome: "draw" });
  });
});

describe("sortForLeaderboard", () => {
  it("orders best-first by steps, then time, then server finish", () => {
    const results = [
      finished("slow", 5, 9000, 9000),
      dnf("dnf"),
      finished("best", 2, 1000, 1000),
      finished("mid", 2, 2000, 2000),
    ];
    expect(sortForLeaderboard(results).map((r) => r.playerId)).toEqual([
      "best",
      "mid",
      "slow",
      "dnf",
    ]);
  });
});
