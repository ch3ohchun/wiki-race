import type { ShareCardData } from "@wikirace/ui";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { BoardRow, Standing } from "../api/client";
import { ResultScreen } from "./ResultScreen";

function card(percentile: number | null): ShareCardData {
  return {
    brand: "WikiRace",
    challengeNumber: "Daily",
    startTitle: "Sailing ship",
    targetTitle: "Politics",
    nickname: null,
    steps: 4,
    elapsedMs: 80_000,
    percentile,
    challengeUrl: "https://wikirace.test",
  };
}

function rows(n: number, youAt?: number): BoardRow[] {
  return Array.from({ length: n }, (_, i) => ({
    rank: i + 1,
    name: `Player ${i + 1}`,
    steps: 3,
    elapsedMs: 30_000 + i * 1000,
    you: i + 1 === youAt,
  }));
}

function show(props: {
  percentile?: number | null;
  standing?: Standing | null;
  sameStartOnly?: boolean;
  card?: Partial<ShareCardData>;
}) {
  render(
    <ResultScreen
      heading="You reached the target!"
      steps={4}
      elapsedMs={80_000}
      path={[]}
      shareData={{ ...card(props.percentile ?? null), ...props.card }}
      reached
      sameStartOnly={props.sameStartOnly ?? false}
      standing={props.standing ?? null}
    />,
  );
}

describe("ResultScreen: where the run stands", () => {
  it("Daily: your rank among today's players, and the top 10 with you marked", () => {
    show({
      percentile: 83,
      standing: { mode: "daily", total: 340, you: { rank: 3, steps: 3, elapsedMs: 32_000, thisRun: true }, top: rows(10, 3) },
    });
    expect(screen.getByTestId("result-rank")).toHaveTextContent("Today's rank: #3 of 340");
    expect(screen.getByText("Beat 83% of players by steps")).toBeInTheDocument();

    const board = screen.getByTestId("daily-board");
    expect(within(board).getByText("Today's top 10")).toBeInTheDocument();
    expect(within(board).getByText("340 players")).toBeInTheDocument();
    const items = within(board).getAllByRole("listitem");
    expect(items).toHaveLength(10);
    expect(items[2]).toHaveTextContent("Player 3You");
    expect(items[2]).toHaveClass("bg-[#F6CF5A]");
  });

  it("Daily: further down, your place follows the top 10, ranked by your first finish", () => {
    show({
      standing: { mode: "daily", total: 340, you: { rank: 57, steps: 6, elapsedMs: 200_000, thisRun: false }, top: rows(10) },
    });
    expect(screen.getByTestId("result-rank")).toHaveTextContent("Today's rank: #57 of 340");
    expect(screen.getByTestId("result-rank")).toHaveTextContent("Your best run today is the one that's ranked");
    const items = within(screen.getByTestId("daily-board")).getAllByRole("listitem");
    expect(items[items.length - 1]).toHaveTextContent("57You6 steps · 03:20");
  });

  it("Custom Daily: the same rank and board, for its own race", () => {
    show({
      standing: { mode: "custom", total: 12, you: { rank: 2, steps: 3, elapsedMs: 31_000, thisRun: true }, top: rows(5, 2) },
    });
    expect(screen.getByTestId("result-rank")).toHaveTextContent("Today's rank: #2 of 12");
    expect(within(screen.getByTestId("daily-board")).getAllByRole("listitem")).toHaveLength(5);
  });

  it("makes the share card a taller one when it carries today's top 10", () => {
    show({
      card: { board: { title: "Today's top 10", note: "12 players", rows: rows(3, 2) } },
    });
    const img = screen.getByAltText("share card");
    expect(img).toHaveAttribute("data-format", "portrait");
    expect(img).toHaveAttribute("width", "1080");
    expect(img).toHaveAttribute("height", "1350");
    expect(decodeURIComponent(img.getAttribute("src") ?? "")).toContain("Player 3");
  });

  it("keeps the square card without a board", () => {
    show({});
    const img = screen.getByAltText("share card");
    expect(img).toHaveAttribute("data-format", "square");
    expect(img).toHaveAttribute("height", "1080");
  });

  it("says which try a player's best run was, when it wasn't their first", () => {
    const top = rows(3, 2).map((row) => (row.rank === 1 ? { ...row, attempt: 4 } : row));
    show({ standing: { mode: "daily", total: 3, you: { rank: 2, steps: 3, elapsedMs: 31_000, attempt: 1, thisRun: true }, top } });
    const items = within(screen.getByTestId("daily-board")).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("3 steps · 00:30 · try 4");
    expect(items[1]).not.toHaveTextContent("try");
  });

  it("Politics: compared only with players from the same start", () => {
    show({ percentile: 40, sameStartOnly: true, standing: { mode: "politics", percentile: 40, others: 12 } });
    expect(screen.getByText("Beat 40% of players from the same start")).toBeInTheDocument();
    expect(screen.queryByTestId("daily-board")).toBeNull();
  });

  it("Politics: the first explorer of a start is told so; a start with too few players says nothing", () => {
    show({ sameStartOnly: true, standing: { mode: "politics", percentile: null, others: 0 } });
    expect(screen.getByText("You're the first to set out from this start!")).toBeInTheDocument();
  });

  it("says nothing about others when too few have played that start", () => {
    show({ sameStartOnly: true, standing: { mode: "politics", percentile: null, others: 2 } });
    expect(screen.queryByText(/first to set out/)).toBeNull();
    expect(screen.queryByText(/Beat/)).toBeNull();
  });
});
