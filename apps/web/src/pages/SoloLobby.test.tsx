import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { Boat, BoardStanding, Fleet, PageChoice } from "../api/client";
import type { PlayDeps } from "./Play";
import { type LobbyDeps, SoloLobby, SoloRoute } from "./SoloLobby";

const boat = (from: number, extra: Partial<Boat> = {}): Boat => ({
  from,
  to: from + 1,
  startTitle: `Start ${from}`,
  targetTitle: `Target ${from + 1}`,
  tried: 0,
  docked: 0,
  bestSteps: null,
  you: null,
  ...extra,
});

const fleetOf = (boats: Boat[], harbor: Fleet["harbor"] = []): Fleet => ({ needed: 3, boats, harbor });

const nobody: BoardStanding = { mode: "pair", total: 0, tried: 0, you: null, top: [] };

function makeDeps(overrides: Partial<LobbyDeps> = {}): LobbyDeps {
  return {
    getBoats: vi.fn(async () => fleetOf([boat(100), boat(200)])),
    drawPages: vi.fn(async (_lang: string, count: 1 | 2) =>
      count === 2
        ? [
            { pageId: 7, title: "Seal" },
            { pageId: 8, title: "Steel" },
          ]
        : [{ pageId: 9, title: "Wax" }],
    ),
    searchArticles: vi.fn(async (): Promise<PageChoice[] | null> => [
      { pageId: 31, title: "Sealing wax" },
      { pageId: 32, title: "Seal script" },
    ]),
    getPairStanding: vi.fn(async () => nobody),
    ...overrides,
  };
}

/** Where the lobby sent the player. */
function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname + location.search}</output>;
}

function show(deps: LobbyDeps, entry = "/solo?wiki=en") {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <SoloLobby deps={deps} />
      <Where />
    </MemoryRouter>,
  );
}

const startField = () => screen.getByRole("combobox", { name: "Start" });
const targetField = () => screen.getByRole("combobox", { name: "Target" });

describe("the Solo page", () => {
  it("opens on the first boat you haven't sailed, and sets sail on it", async () => {
    const deps = makeDeps({
      getBoats: vi.fn(async () => fleetOf([boat(100, { you: "docked" }), boat(200, { you: "tried" }), boat(300)])),
    });
    show(deps);
    expect(await screen.findByDisplayValue("Start 300")).toBe(startField());
    expect(targetField()).toHaveValue("Target 301");
    expect(deps.drawPages).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Set sail" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/solo?wiki=en&from=300&to=301&via=boat");
  });

  it("rolls the dice when every boat has been sailed", async () => {
    const deps = makeDeps({ getBoats: vi.fn(async () => fleetOf([boat(100, { you: "docked" })])) });
    show(deps);
    expect(await screen.findByDisplayValue("Seal")).toBe(startField());
    expect(targetField()).toHaveValue("Steel");
    fireEvent.click(screen.getByRole("button", { name: "Set sail" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/solo?wiki=en&from=7&to=8&via=dice");
  });

  it("rolls both, or one end (never onto the other end's page)", async () => {
    const deps = makeDeps();
    show(deps);
    await screen.findByDisplayValue("Start 100");
    fireEvent.click(screen.getByRole("button", { name: "Roll both" }));
    expect(await screen.findByDisplayValue("Seal")).toBe(startField());
    fireEvent.click(screen.getByRole("button", { name: "Roll a random target" }));
    expect(await screen.findByDisplayValue("Wax")).toBe(targetField());
    expect(deps.drawPages).toHaveBeenLastCalledWith("en", 1, 7);
    fireEvent.click(screen.getByRole("button", { name: "Set sail" }));
    // Both ends from the dice: a dice race.
    expect(screen.getByTestId("where")).toHaveTextContent("/solo?wiki=en&from=7&to=9&via=dice");
  });

  it("says so when the dice don't roll", async () => {
    const deps = makeDeps({ drawPages: vi.fn(async () => null) });
    show(deps);
    await screen.findByDisplayValue("Start 100");
    fireEvent.click(screen.getByRole("button", { name: "Roll both" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The dice didn't roll");
    expect(startField()).toHaveValue("Start 100");
  });

  it("offers Wikipedia's titles for what's typed, to choose with the mouse or the keyboard", async () => {
    const deps = makeDeps();
    show(deps);
    await screen.findByDisplayValue("Start 100");
    fireEvent.focus(startField());
    fireEvent.change(startField(), { target: { value: "Seal" } });
    const list = await screen.findByRole("listbox", { name: "Start" });
    expect(deps.searchArticles).toHaveBeenCalledWith("en", "Seal");
    fireEvent.mouseDown(within(list).getByRole("option", { name: "Seal script" }));
    expect(startField()).toHaveValue("Seal script");

    fireEvent.focus(targetField());
    fireEvent.change(targetField(), { target: { value: "Seal" } });
    await screen.findByRole("listbox", { name: "Target" });
    fireEvent.keyDown(targetField(), { key: "ArrowDown" }); // the first suggestion is active; down moves to the second
    fireEvent.keyDown(targetField(), { key: "ArrowUp" });
    fireEvent.keyDown(targetField(), { key: "Enter" });
    expect(targetField()).toHaveValue("Sealing wax");

    fireEvent.click(screen.getByRole("button", { name: "Set sail" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/solo?wiki=en&from=32&to=31&via=pick");
  });

  it("says when nothing matches, or the search isn't working", async () => {
    const searchArticles = vi.fn(async (_l: string, q: string) => (q === "zzz" ? [] : null));
    show(makeDeps({ searchArticles }));
    await screen.findByDisplayValue("Start 100");
    fireEvent.focus(startField());
    fireEvent.change(startField(), { target: { value: "zzz" } });
    expect(await screen.findByText("No article by that name.")).toBeInTheDocument();
    fireEvent.change(startField(), { target: { value: "seal" } });
    expect(await screen.findByText(/Search isn't working right now/)).toBeInTheDocument();
  });

  it("won't set sail on a title that wasn't chosen from the suggestions, or on the same article twice", async () => {
    const deps = makeDeps({ searchArticles: vi.fn(async () => [{ pageId: 101, title: "Target 101" }]) });
    show(deps);
    await screen.findByDisplayValue("Start 100");
    fireEvent.change(startField(), { target: { value: "Something typed" } });
    fireEvent.click(screen.getByRole("button", { name: "Set sail" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Pick an article from the suggestions.");
    expect(screen.getByTestId("where")).toHaveTextContent("/solo?wiki=en");
    // The start set to the target's own article.
    fireEvent.focus(startField());
    fireEvent.change(startField(), { target: { value: "Target" } });
    fireEvent.mouseDown(await screen.findByRole("option", { name: "Target 101" }));
    expect(screen.getByRole("alert")).toHaveTextContent("The start and the target must be different articles.");
  });

  it("tells how the chosen race has gone, with its top 10 on request", async () => {
    const top = [
      { rank: 1, name: "Mei", steps: 3, elapsedMs: 50_000, attempt: 1, you: false },
      { rank: 2, name: "Ice", steps: 4, elapsedMs: 40_000, attempt: 2, you: false },
    ];
    const deps = makeDeps({
      getPairStanding: vi.fn(async () => ({ mode: "pair" as const, total: 2, tried: 9, you: null, top })),
    });
    show(deps);
    const info = await screen.findByTestId("race-info");
    expect(info).toHaveTextContent(
      "9 players have set out on this race and 2 reached the target, the best in 3 steps.",
    );
    expect(deps.getPairStanding).toHaveBeenCalledWith("en", { from: 100, to: 101 });
    fireEvent.click(within(info).getByRole("button", { name: "See the top 10" }));
    expect(within(info).getByText("Mei")).toBeInTheDocument();
    expect(within(info).getByText(/try 2/)).toBeInTheDocument();
  });

  it("says so when nobody has raced the chosen race yet", async () => {
    show(makeDeps());
    expect(await screen.findByTestId("race-info")).toHaveTextContent("Nobody has raced this one yet");
  });

  it("shows each boat's voyage, and a boat chosen from the sea goes in the fields", async () => {
    const deps = makeDeps({
      getBoats: vi.fn(async () =>
        fleetOf([
          boat(100, { tried: 4, docked: 2, bestSteps: 3, you: "docked" }),
          boat(200, { tried: 7, docked: 0 }),
          boat(300),
        ]),
      ),
    });
    show(deps);
    await screen.findByDisplayValue("Start 200");
    const [first, second, third] = screen.getAllByTestId("boat");
    expect(first).toHaveTextContent("Start 100 → Target 101");
    expect(first).toHaveTextContent("2/3 in port");
    expect(first).toHaveTextContent("4 set out");
    expect(first).toHaveTextContent("best: 3 steps");
    expect(first).toHaveTextContent("You made port");
    expect(second).toHaveTextContent("Tough one"); // seven set out, nobody arrived
    expect(second).toHaveAttribute("aria-pressed", "true"); // the race in the fields
    fireEvent.click(third!);
    expect(startField()).toHaveValue("Start 300");
    expect(targetField()).toHaveValue("Target 301");
    expect(third).toHaveAttribute("aria-pressed", "true");
  });

  it("lists the harbor's latest arrivals with the players who brought them in", async () => {
    const deps = makeDeps({
      getBoats: vi.fn(async () =>
        fleetOf(
          [boat(100)],
          [{ from: 50, to: 51, startTitle: "Ink", targetTitle: "Stamp", dockedAt: 1, bestSteps: 2, crew: ["Mei", "Ice", "Ann"] }],
        ),
      ),
    });
    show(deps);
    const harbor = await screen.findByTestId("harbor");
    expect(harbor).toHaveTextContent("Ink → Stamp");
    expect(harbor).toHaveTextContent("Brought in by Mei, Ice, and Ann");
    fireEvent.click(within(harbor).getByRole("button"));
    expect(startField()).toHaveValue("Ink");
    fireEvent.click(screen.getByRole("button", { name: "Set sail" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/solo?wiki=en&from=50&to=51&via=boat");
  });
});

describe("/solo", () => {
  const playDeps = (): PlayDeps => ({
    ensureSession: vi.fn(async () => {}),
    startMatch: vi.fn(() => new Promise<never>(() => {})),
    getArticle: vi.fn(),
    navigate: vi.fn(),
    getPercentile: vi.fn(async () => null),
  });

  it("is the Solo page without a race", async () => {
    const play = playDeps();
    render(
      <MemoryRouter initialEntries={["/solo?wiki=en"]}>
        <SoloRoute lobbyDeps={makeDeps()} playDeps={play} />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("heading", { name: "Solo Challenge" })).toBeInTheDocument();
    expect(play.startMatch).not.toHaveBeenCalled();
  });

  it("is the race itself when the link names one", async () => {
    const play = playDeps();
    render(
      <MemoryRouter initialEntries={["/solo?wiki=en&from=1&to=9"]}>
        <SoloRoute lobbyDeps={makeDeps()} playDeps={play} />
      </MemoryRouter>,
    );
    await vi.waitFor(() =>
      expect(play.startMatch).toHaveBeenCalledWith("solo", "en", undefined, { race: { from: 1, to: 9 } }),
    );
    expect(screen.queryByRole("heading", { name: "Solo Challenge" })).toBeNull();
  });
});
