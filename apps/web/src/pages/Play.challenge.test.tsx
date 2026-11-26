import { formatElapsed } from "@wikirace/ui";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BoardStanding } from "../api/client";
import type { Article } from "../game/types";
import { Play, type PlayDeps, challengeUrl, linkedRace } from "./Play";

const page = (pageId: number, title: string, link: string): Article => ({
  pageId,
  language: "en",
  title,
  html: `<a href="./${link}">${link}</a>`,
  links: [link],
  revisionId: 1,
  redirectedFrom: null,
});

const OFFICIAL_MS = 70_000;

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
        : { type: "NAVIGATION_ACK", payload: { steps: 2, currentPageId: 9, elapsedMs: OFFICIAL_MS } },
    ),
    getPercentile: vi.fn(async () => null),
    getStanding: vi.fn(async () => null),
    getPairStanding: vi.fn(async () => null),
    saveDisplayName: vi.fn(async () => {}),
    ...overrides,
  };
}

function show(mode: "solo" | "daily" | "politics" | "custom", deps: PlayDeps, entry = `/${mode}?wiki=en`) {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Play mode={mode} deps={deps} />
    </MemoryRouter>,
  );
}

/** Play Start → Mid → Politics on whatever Play is rendered. */
async function finishShown() {
  await screen.findByRole("heading", { name: "Start" });
  fireEvent.click(within(screen.getByTestId("reader-article")).getByText("Mid"));
  await screen.findByRole("heading", { name: "Mid" });
  fireEvent.click(within(screen.getByTestId("reader-article")).getByText("Politics"));
  await screen.findByText("You reached the target!");
}

function stubShare(share?: (data: unknown) => Promise<void>, writeText?: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "share", { value: share, configurable: true, writable: true });
  Object.defineProperty(navigator, "clipboard", {
    value: writeText === undefined ? undefined : { writeText },
    configurable: true,
    writable: true,
  });
}

const board = (
  rows: BoardStanding["top"],
  you: BoardStanding["you"] = null,
  needed?: number,
): BoardStanding => ({
  mode: "pair",
  total: rows.length,
  you,
  top: rows,
  ...(needed !== undefined ? { needed } : {}),
});

describe("challenge links", () => {
  afterEach(() => {
    stubShare(undefined, undefined);
    localStorage.clear();
  });

  it("reads a link's race: two different page ids", () => {
    expect(linkedRace("12", "34")).toEqual({ from: 12, to: 34 });
    expect(linkedRace("12", "12")).toBeNull();
    expect(linkedRace("12", null)).toBeNull();
    expect(linkedRace("x", "34")).toBeNull();
    expect(linkedRace("-1", "34")).toBeNull();
    // Exotic numeric forms Number() would accept are not page ids.
    expect(linkedRace("1e3", "34")).toBeNull();
    expect(linkedRace("0x10", "34")).toBeNull();
    expect(linkedRace(" 10 ", "34")).toBeNull();
    expect(linkedRace("1.5", "34")).toBeNull();
    expect(challengeUrl("https://wikirace.win", "zh-tw", { from: 12, to: 34 })).toBe(
      "https://wikirace.win/solo?wiki=zh-tw&from=12&to=34",
    );
  });

  it("a friend's link starts that very race; racing it again keeps it, or the Solo page has another", async () => {
    const deps = makeDeps();
    show("solo", deps, "/solo?wiki=en&from=1&to=9");
    await finishShown();
    expect(deps.startMatch).toHaveBeenCalledWith("solo", "en", undefined, { race: { from: 1, to: 9 } });
    expect(screen.getByRole("link", { name: "Race this again" })).toHaveAttribute("href", "/solo?wiki=en&from=1&to=9");
    expect(screen.getByRole("link", { name: "Another race" })).toHaveAttribute("href", "/solo?wiki=en");
  });

  it("a link that doesn't name two pages says so instead of starting another race", async () => {
    const deps = makeDeps();
    show("solo", deps, "/solo?wiki=en&from=1&to=abc");
    expect(await screen.findByText(/its link is incomplete or wrong/)).toBeInTheDocument();
    expect(deps.startMatch).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Another race" })).toHaveAttribute("href", "/solo?wiki=en");
  });

  it("says which kind of trouble a link the server can't open is in", async () => {
    const { ApiError } = await import("../api/client");
    for (const [code, text] of [
      ["race_page_missing", /one of its pages doesn't exist on Wikipedia, or isn't an article/],
      ["race_unavailable", /Wikipedia isn't answering right now/],
    ] as const) {
      const deps = makeDeps({
        startMatch: vi.fn(async () => {
          throw new ApiError(code === "race_unavailable" ? 503 : 404, code);
        }),
      });
      const { unmount } = render(
        <MemoryRouter initialEntries={["/solo?wiki=en&from=1&to=9"]}>
          <Play mode="solo" deps={deps} />
        </MemoryRouter>,
      );
      expect(await screen.findByText(text)).toBeInTheDocument();
      unmount();
    }
  });

  it("starts a race the Solo page chose the way it chose it, and a boat's result says how far it is from docking", async () => {
    const getPairStanding = vi.fn(async () =>
      // The crew size comes from the server (needed), not a hard-coded 3.
      board([{ rank: 1, name: "Mei", steps: 2, elapsedMs: 50_000, attempt: 1, you: false }], null, 4),
    );
    const deps = makeDeps({ getPairStanding });
    show("solo", deps, "/solo?wiki=en&from=1&to=9&via=boat");
    await finishShown();
    expect(deps.startMatch).toHaveBeenCalledWith("solo", "en", undefined, { race: { from: 1, to: 9 }, via: "boat" });
    expect(screen.getByRole("link", { name: "Race this again" })).toHaveAttribute(
      "href",
      "/solo?wiki=en&from=1&to=9&via=boat",
    );
    expect(await screen.findByTestId("result-note")).toHaveTextContent("This boat: 1/4 players have made port.");
  });

  it("a boat's third arrival is told it docked", async () => {
    const rows = ["Mei", "Ice", "Racer"].map((name, i) => ({
      rank: i + 1,
      name,
      steps: 2,
      elapsedMs: 50_000 + i,
      attempt: 1,
      you: name === "Racer",
    }));
    const deps = makeDeps({ getPairStanding: vi.fn(async () => board(rows)) });
    show("solo", deps, "/solo?wiki=en&from=1&to=9&via=boat");
    await finishShown();
    expect(await screen.findByTestId("result-note")).toHaveTextContent("This boat has docked");
  });

  it("a race that isn't a boat says nothing about docking", async () => {
    const deps = makeDeps({ getPairStanding: vi.fn(async () => board([])) });
    show("solo", deps, "/solo?wiki=en&from=1&to=9&via=pick");
    await finishShown();
    expect(deps.startMatch).toHaveBeenCalledWith("solo", "en", undefined, { race: { from: 1, to: 9 }, via: "pick" });
    await vi.waitFor(() => expect(deps.getPairStanding).toHaveBeenCalled());
    expect(screen.queryByTestId("result-note")).toBeNull();
  });

  it("challenge a friend: shares a link to this race with a line about the run", async () => {
    const share = vi.fn(async () => {});
    stubShare(share);
    show("solo", makeDeps());
    await finishShown();
    fireEvent.click(screen.getByRole("button", { name: "Challenge a friend" }));
    await vi.waitFor(() => expect(share).toHaveBeenCalled());
    expect(share).toHaveBeenCalledWith({
      title: "WikiRace",
      text: `WikiRace: from «Start» to «Politics» — my result: 2 steps · ${formatElapsed(OFFICIAL_MS)}. Can you beat it?`,
      url: `${location.origin}/solo?wiki=en&from=1&to=9`,
    });
    expect(screen.queryByRole("status")).toBeNull(); // the share sheet was the feedback
  });

  it("without a share sheet the link is copied, and the screen says so", async () => {
    const writeText = vi.fn(async () => {});
    stubShare(undefined, writeText);
    show("politics", makeDeps());
    await finishShown();
    fireEvent.click(screen.getByRole("button", { name: "Challenge a friend" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Challenge link copied");
    // Politics' race is raced in Solo: the same start and the same target.
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining(`${location.origin}/solo?wiki=en&from=1&to=9`));
  });

  it("when nothing can copy, the screen shows the link to copy by hand", async () => {
    stubShare(undefined, undefined);
    show("solo", makeDeps());
    await screen.findByRole("heading", { name: "Start" });
    fireEvent.click(screen.getByTestId("reader-giveup"));
    fireEvent.click(screen.getByTestId("reader-giveup"));
    await screen.findByText(/You gave up/);
    fireEvent.click(screen.getByRole("button", { name: "Challenge a friend" }));
    expect(await screen.findByTestId("challenge-url")).toHaveTextContent(`${location.origin}/solo?wiki=en&from=1&to=9`);
  });

  it("the Daily sends friends to today's Daily, not to a replay of it", async () => {
    const share = vi.fn(async () => {});
    stubShare(share);
    show("daily", makeDeps());
    await finishShown();
    fireEvent.click(screen.getByRole("button", { name: "Challenge a friend" }));
    await vi.waitFor(() => expect(share).toHaveBeenCalled());
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining("Today's WikiRace Daily Challenge"),
        url: `${location.origin}/daily?wiki=en`,
      }),
    );
  });

  it("the Custom Daily has no challenge link: its link is its owner's to give", async () => {
    show("custom", makeDeps(), "/custom/k?wiki=en");
    await finishShown();
    expect(screen.queryByRole("button", { name: "Challenge a friend" })).toBeNull();
  });
});

describe("a Solo race's board", () => {
  afterEach(() => localStorage.clear());

  it("shows everyone who raced the same two pages, once someone else has", async () => {
    const getPairStanding = vi.fn(async () =>
      board(
        [
          { rank: 1, name: "Mei", steps: 2, elapsedMs: 50_000, attempt: 1, you: false },
          { rank: 2, name: "Racer", steps: 2, elapsedMs: OFFICIAL_MS, attempt: 1, you: true },
        ],
        { rank: 2, steps: 2, elapsedMs: OFFICIAL_MS, attempt: 1, thisRun: true },
      ),
    );
    show("solo", makeDeps({ getPairStanding }), "/solo?wiki=en&from=1&to=9");
    await finishShown();
    expect(getPairStanding).toHaveBeenCalledWith("en", { from: 1, to: 9 });
    const shown = await screen.findByTestId("daily-board");
    expect(within(shown).getByText("Top 10 on this race")).toBeInTheDocument();
    expect(within(shown).getByText("Mei")).toBeInTheDocument();
    expect(screen.getByTestId("result-rank")).toHaveTextContent("Rank on this race: #2 of 2");
    // A Solo race's board stays on the screen: the card stays square.
    expect(screen.getByAltText("share card")).toHaveAttribute("data-format", "square");
  });

  it("isn't shown while you're the only one who raced it", async () => {
    const getPairStanding = vi.fn(async () =>
      board(
        [{ rank: 1, name: "Racer", steps: 2, elapsedMs: OFFICIAL_MS, attempt: 1, you: true }],
        { rank: 1, steps: 2, elapsedMs: OFFICIAL_MS, attempt: 1, thisRun: true },
      ),
    );
    show("solo", makeDeps({ getPairStanding }));
    await finishShown();
    await vi.waitFor(() => expect(getPairStanding).toHaveBeenCalled());
    expect(screen.queryByTestId("daily-board")).toBeNull();
    expect(screen.queryByTestId("result-rank")).toBeNull();
  });

  it("after a give-up, still shows how the others did", async () => {
    const getPairStanding = vi.fn(async () =>
      board([{ rank: 1, name: "Mei", steps: 3, elapsedMs: 50_000, attempt: 2, you: false }]),
    );
    show("solo", makeDeps({ getPairStanding }), "/solo?wiki=en&from=1&to=9");
    await screen.findByRole("heading", { name: "Start" });
    fireEvent.click(screen.getByTestId("reader-giveup"));
    fireEvent.click(screen.getByTestId("reader-giveup"));
    const shown = await screen.findByTestId("daily-board");
    expect(within(shown).getByText("Mei")).toBeInTheDocument();
    expect(within(shown).getByText(/try 2/)).toBeInTheDocument();
  });
});
