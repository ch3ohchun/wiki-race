import { act, fireEvent, render, screen, within } from "@testing-library/react";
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

async function finish(mode: "daily" | "politics" | "solo" | "custom", deps: PlayDeps) {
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

/** Play Start → Mid → Politics on whatever Play is rendered. */
async function finishShown() {
  await screen.findByRole("heading", { name: "Start" });
  fireEvent.click(within(screen.getByTestId("reader-article")).getByText("Mid"));
  await screen.findByRole("heading", { name: "Mid" });
  fireEvent.click(within(screen.getByTestId("reader-article")).getByText("Politics"));
  await screen.findByText("You reached the target!");
}

/** The share card's SVG source, from the result screen's preview image. */
function cardSvg(): string {
  return decodeURIComponent(screen.getByAltText("share card").getAttribute("src") ?? "");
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

  it("shows the Custom Daily's own rank and board, and prints the top 10 on its card", async () => {
    const deps = makeDeps({
      getStanding: vi.fn(async () => ({
        mode: "custom" as const,
        total: 8,
        you: { rank: 2, steps: 2, elapsedMs: 41_000, thisRun: true },
        top: [
          { rank: 1, name: "Ana", steps: 1, elapsedMs: 9_000, you: false },
          { rank: 2, name: "Mei", steps: 2, elapsedMs: 41_000, you: true },
        ],
      })),
    });
    await finish("custom", deps);
    expect(deps.getStanding).toHaveBeenCalledWith("custom", "en", 2);
    expect(await screen.findByTestId("result-rank")).toHaveTextContent("Today's rank: #2 of 8");
    expect(screen.getByTestId("daily-board")).toHaveTextContent("Ana");
    const img = screen.getByAltText("share card");
    expect(img).toHaveAttribute("data-format", "portrait");
    const svg = decodeURIComponent(img.getAttribute("src") ?? "");
    expect(svg).toContain("Today&apos;s top 10");
    expect(svg).toContain("8 players");
  });

  it("keeps the daily card tall while the board loads, and square when there's none", async () => {
    let answer: (s: null) => void = () => {};
    const deps = makeDeps({ getStanding: vi.fn(() => new Promise<null>((resolve) => (answer = resolve))) });
    await finish("daily", deps);
    expect(screen.getByAltText("share card")).toHaveAttribute("data-format", "portrait");
    await act(async () => answer(null));
    expect(screen.getByAltText("share card")).toHaveAttribute("data-format", "square");
  });

  it("puts your rank beside the card's board when you placed below it", async () => {
    const deps = makeDeps({
      getStanding: vi.fn(async () => ({
        mode: "daily" as const,
        total: 40,
        you: { rank: 23, steps: 2, elapsedMs: 41_000, thisRun: true },
        top: [{ rank: 1, name: "Ana", steps: 1, elapsedMs: 9_000, you: false }],
      })),
    });
    await finish("daily", deps);
    await screen.findByTestId("result-rank");
    const svg = decodeURIComponent(screen.getByAltText("share card").getAttribute("src") ?? "");
    expect(svg).toContain("Today&apos;s rank: #23 of 40");
  });

  it("hands the target's summary to the game screen", async () => {
    const deps = makeDeps({
      startMatch: vi.fn(async () => ({
        roomId: "r",
        matchId: "m",
        startPageId: 1,
        targetPageId: 9,
        wikiLanguage: "en",
        startTitle: "Start",
        targetTitle: "Politics",
        targetSummary: "Politics is the set of activities of governing.",
      })),
    });
    render(
      <MemoryRouter>
        <Play mode="daily" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Start" });
    expect(screen.getByTestId("reader-target-about")).toHaveTextContent("Politics is the set of activities of governing.");
  });

  it("notes on the card when your ranked run is another one (a slower replay)", async () => {
    const board = (thisRun: boolean) => ({
      mode: "daily" as const,
      total: 6,
      you: { rank: 1, steps: 3, elapsedMs: 70_600, thisRun },
      top: [{ rank: 1, name: "Mei", steps: 3, elapsedMs: 70_600, you: true }],
    });
    const replay = makeDeps({ getStanding: vi.fn(async () => board(false)) });
    const { unmount } = render(
      <MemoryRouter>
        <Play mode="daily" deps={replay} />
      </MemoryRouter>,
    );
    await finishShown();
    await screen.findByTestId("daily-board");
    expect(cardSvg()).toContain("6 players · best run counts");
    unmount();

    const first = makeDeps({ getStanding: vi.fn(async () => board(true)) });
    render(
      <MemoryRouter>
        <Play mode="daily" deps={first} />
      </MemoryRouter>,
    );
    await finishShown();
    await screen.findByTestId("daily-board");
    expect(cardSvg()).toContain("6 players");
    expect(cardSvg()).not.toContain("best run counts");
  });

  it("shows today's board after giving up a Daily, ranking the earlier finish", async () => {
    const deps = makeDeps({
      getStanding: vi.fn(async () => ({
        mode: "daily" as const,
        total: 21,
        // The server's latest finished run is this player's ranked one from earlier today.
        you: { rank: 5, steps: 3, elapsedMs: 52_000, thisRun: true },
        top: [{ rank: 1, name: "Ana", steps: 1, elapsedMs: 9_000, you: false }],
      })),
    });
    render(
      <MemoryRouter>
        <Play mode="daily" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Start" });
    fireEvent.click(screen.getByTestId("reader-giveup"));
    fireEvent.click(screen.getByTestId("reader-giveup"));
    await screen.findByText(/You gave up/);
    expect(deps.getStanding).toHaveBeenCalledWith("daily", "en", 0);
    expect(await screen.findByTestId("daily-board")).toHaveTextContent("Ana");
    const rank = screen.getByTestId("result-rank");
    expect(rank).toHaveTextContent("Today's rank: #5 of 21");
    expect(rank).toHaveTextContent("Your best run today is the one that's ranked");
    const img = screen.getByAltText("share card");
    expect(img).toHaveAttribute("data-format", "portrait");
    expect(decodeURIComponent(img.getAttribute("src") ?? "")).toContain("Ana");
  });

  it("shows the board when time runs out on the Custom Daily", async () => {
    const deps = makeDeps({
      startMatch: vi.fn(async () => ({
        roomId: "r",
        matchId: "m",
        startPageId: 1,
        targetPageId: 9,
        wikiLanguage: "en",
        startTitle: "Start",
        targetTitle: "Politics",
        limitMs: 300,
      })),
      getStanding: vi.fn(async () => ({
        mode: "custom" as const,
        total: 4,
        you: null,
        top: [{ rank: 1, name: "Kai", steps: 2, elapsedMs: 30_000, you: false }],
      })),
    });
    render(
      <MemoryRouter>
        <Play mode="custom" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: /Time's up/ }, { timeout: 3000 });
    expect(deps.getStanding).toHaveBeenCalledWith("custom", "en", 0);
    expect(await screen.findByTestId("daily-board")).toHaveTextContent("Kai");
    expect(screen.queryByTestId("result-rank")).toBeNull(); // no finish today, so no rank
  });

  it("asks for no standing after giving up in Politics or Solo", async () => {
    for (const mode of ["politics", "solo"] as const) {
      const deps = makeDeps();
      const { unmount } = render(
        <MemoryRouter>
          <Play mode={mode} deps={deps} />
        </MemoryRouter>,
      );
      await screen.findByRole("heading", { name: "Start" });
      fireEvent.click(screen.getByTestId("reader-giveup"));
      fireEvent.click(screen.getByTestId("reader-giveup"));
      await screen.findByText(/You gave up/);
      expect(deps.getStanding).not.toHaveBeenCalled();
      expect(screen.getByAltText("share card")).toHaveAttribute("data-format", "square");
      unmount();
    }
  });

  it("tells the first player from a Politics start so", async () => {
    const deps = makeDeps({ getStanding: vi.fn(async () => ({ mode: "politics" as const, percentile: null, others: 0 })) });
    await finish("politics", deps);
    expect(deps.getStanding).toHaveBeenCalledWith("politics", "en", 2);
    expect(await screen.findByText("You're the first to set out from this start!")).toBeInTheDocument();
  });
});
