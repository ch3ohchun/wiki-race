import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Article } from "../game/types";
import { setPlayerName } from "../lib/player";
import { Play, type PlayDeps } from "./Play";

const page = (pageId: number, title: string, link: string): Article => ({
  pageId,
  language: "en",
  title,
  html: `<a href="./${link}">${link}</a>`,
  links: [link],
  revisionId: 1,
  redirectedFrom: null,
});

function makeDeps(overrides: Partial<PlayDeps> = {}): PlayDeps {
  return {
    ensureSession: vi.fn(async () => {}),
    startMatch: vi.fn(async () => ({
      roomId: "r",
      matchId: "m",
      startPageId: 1,
      targetPageId: 9,
      wikiLanguage: "en",
      startTitle: "Start",
      targetTitle: "Politics",
    })),
    getArticle: vi.fn(async (_lang: string, id: number) => (id === 2 ? page(2, "Mid", "Politics") : page(1, "Start", "Mid"))),
    navigate: vi.fn(async (_room: string, move: { toTitle: string }) =>
      move.toTitle === "Mid"
        ? { type: "NAVIGATION_ACK", payload: { steps: 1, currentPageId: 2 } }
        : { type: "NAVIGATION_ACK", payload: { steps: 2, currentPageId: 9 } },
    ),
    getPercentile: vi.fn(async () => null),
    getStanding: vi.fn(async () => null),
    saveDisplayName: vi.fn(async () => {}),
    ...overrides,
  };
}

async function finish(mode: "daily" | "politics" | "solo", deps: PlayDeps) {
  render(
    <MemoryRouter>
      <Play mode={mode} deps={deps} />
    </MemoryRouter>,
  );
  await screen.findByRole("heading", { name: "Start" });
  fireEvent.click(within(screen.getByTestId("reader-article")).getByText("Mid"));
  await screen.findByRole("heading", { name: "Mid" });
  fireEvent.click(within(screen.getByTestId("reader-article")).getByText("Politics"));
  await screen.findByText("You reached the target!");
}

describe("Play: rankings and the player's name", () => {
  afterEach(() => localStorage.clear());

  it("sends the name kept in this browser when a game starts", async () => {
    setPlayerName("Mei");
    const deps = makeDeps();
    await finish("solo", deps);
    expect(deps.saveDisplayName).toHaveBeenCalledWith("Mei");
  });

  it("sends no name when the player never chose one", async () => {
    const deps = makeDeps();
    await finish("solo", deps);
    expect(deps.saveDisplayName).not.toHaveBeenCalled();
    expect(deps.getStanding).not.toHaveBeenCalled(); // Solo has no shared ranking
  });

  it("shows today's rank and board after a Daily", async () => {
    const deps = makeDeps({
      getStanding: vi.fn(async () => ({
        mode: "daily" as const,
        total: 21,
        you: { rank: 4, steps: 2, elapsedMs: 41_000, thisRun: true },
        top: [{ rank: 1, name: "Ana", steps: 1, elapsedMs: 9_000, you: false }],
      })),
    });
    await finish("daily", deps);
    expect(deps.getStanding).toHaveBeenCalledWith("daily", "en", 2);
    expect(await screen.findByTestId("result-rank")).toHaveTextContent("Today's rank: #4 of 21");
    expect(screen.getByTestId("daily-board")).toHaveTextContent("Ana");
  });

  it("tells the first player from a Politics start so", async () => {
    const deps = makeDeps({ getStanding: vi.fn(async () => ({ mode: "politics" as const, percentile: null, others: 0 })) });
    await finish("politics", deps);
    expect(deps.getStanding).toHaveBeenCalledWith("politics", "en", 2);
    expect(await screen.findByText("You're the first to set out from this start!")).toBeInTheDocument();
  });
});
