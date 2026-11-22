import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { Article } from "../game/types";
import { QuickMatch, type QuickDeps } from "./QuickMatch";

function article(pageId: number, title: string, html = ""): Article {
  return { pageId, language: "en", title, html, links: [], revisionId: 1, redirectedFrom: null };
}

const pages: Record<number, Article> = {
  1: { ...article(1, "Start", '<a href="./Mid">Mid</a>'), links: ["Mid"] },
  2: { ...article(2, "Mid", '<a href="./Politics">Politics</a>'), links: ["Politics"] },
  9: article(9, "Politics"),
};

/** A stand-in WebSocket: records what the client sends, lets the test push frames. */
class FakeSocket extends EventTarget {
  sent: { type: string; payload: Record<string, unknown> }[] = [];
  send(data: string) {
    this.sent.push(JSON.parse(data) as { type: string; payload: Record<string, unknown> });
  }
  close() {}
  async push(type: string, payload: Record<string, unknown>) {
    await act(async () => {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type, payload }) }));
    });
  }
}

/** Start a race against one opponent and return the socket, ready at the start article. */
async function startRace(): Promise<FakeSocket> {
  const socket = new FakeSocket();
  const deps: QuickDeps = {
    getSession: vi.fn(async () => ({ userId: "u1", displayName: "Racer" })),
    matchJoin: vi.fn(async () => ({ status: "matched" as const, ticket: "t", roomId: "room" })),
    matchPoll: vi.fn(),
    matchCancel: vi.fn(async () => {}),
    getArticle: vi.fn(async (_lang: string, id: number) => pages[id] ?? article(id, `Page ${id}`)),
    createSocket: () => socket as unknown as WebSocket,
  };
  render(
    <MemoryRouter>
      <QuickMatch deps={deps} />
    </MemoryRouter>,
  );
  await waitFor(() => expect(deps.matchJoin).toHaveBeenCalled());
  await act(async () => {
    socket.dispatchEvent(new Event("open"));
  });
  const me = socket.sent.find((f) => f.type === "JOIN_ROOM")?.payload.displayName as string;
  await socket.push("ROOM_SNAPSHOT", {
    players: [
      { playerId: "me", displayName: me, steps: 0, currentPageId: null, connected: true, ready: true },
      { playerId: "opp", displayName: "Rival", steps: 0, currentPageId: null, connected: true, ready: true },
    ],
  });
  await socket.push("MATCH_STARTED", { startPageId: 1, targetPageId: 9 });
  await screen.findByRole("heading", { name: "Start" });
  return socket;
}

function cardSvg(): string {
  const src = screen.getByAltText("share card").getAttribute("src") ?? "";
  return decodeURIComponent(src.split(",").slice(1).join(","));
}

describe("QuickMatch result card", () => {
  it("keeps the loser's path and gives no title when the opponent finished first", async () => {
    const socket = await startRace();
    fireEvent.click(within(screen.getByTestId("reader-article")).getByText("Mid"));
    await socket.push("NAVIGATION_ACK", { steps: 1, currentPageId: 2 });
    await screen.findByRole("heading", { name: "Mid" });

    await socket.push("MATCH_FINISHED", {
      results: [
        { playerId: "me", result: "lose" },
        { playerId: "opp", result: "win" },
      ],
    });

    await screen.findByText(/You lost/);
    const path = screen.getByTestId("result-path");
    expect(path).toHaveTextContent("Start");
    expect(path).toHaveTextContent("Mid");
    const svg = cardSvg();
    expect(svg).toContain("Not reached");
    expect(svg).not.toMatch(/>[IVX]+<\/text>/); // no earned tier
    // You never reached the target, so your ship waits at anchor.
    expect(screen.getByTestId("sea-anchor")).toBeInTheDocument();
  });

  it("gives the winner a title earned by reaching the target", async () => {
    const socket = await startRace();
    fireEvent.click(within(screen.getByTestId("reader-article")).getByText("Mid"));
    await socket.push("NAVIGATION_ACK", { steps: 1, currentPageId: 2 });
    await screen.findByRole("heading", { name: "Mid" });
    fireEvent.click(within(screen.getByTestId("reader-article")).getByText("Politics"));
    await socket.push("NAVIGATION_ACK", { steps: 2, currentPageId: 9 });

    await socket.push("MATCH_FINISHED", {
      results: [
        { playerId: "me", result: "win" },
        { playerId: "opp", result: "lose" },
      ],
    });

    await screen.findByText(/You won!/);
    const svg = cardSvg();
    // 2 steps → tier 0; the long title may wrap across two lines.
    const text = svg.replace(/<style>[\s\S]*?<\/style>/, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("The Oracle Who Sees the Path");
    expect(svg).toContain(">I</text>");
    expect(svg).not.toContain("Not reached");
    expect(screen.getByTestId("sea-arrive")).toBeInTheDocument();
  });
});

describe("QuickMatch sea scenes", () => {
  it("searches, sights the opponent, then sets sail while the race loads", async () => {
    const socket = new FakeSocket();
    let release: () => void = () => {};
    const articlesReady = new Promise<void>((resolve) => {
      release = resolve;
    });
    const deps: QuickDeps = {
      getSession: vi.fn(async () => ({ userId: "u1", displayName: "Racer" })),
      matchJoin: vi.fn(async () => ({ status: "waiting" as const, ticket: "t" })),
      matchPoll: vi.fn(async () => ({ status: "matched" as const, roomId: "room" })),
      matchCancel: vi.fn(async () => {}),
      getArticle: vi.fn(async (_lang: string, id: number) => {
        await articlesReady;
        return pages[id] ?? article(id, `Page ${id}`);
      }),
      createSocket: () => socket as unknown as WebSocket,
    };
    render(
      <MemoryRouter>
        <QuickMatch deps={deps} />
      </MemoryRouter>,
    );

    // In the queue: the ship sends out ripples.
    expect(await screen.findByRole("status")).toHaveTextContent("Finding an opponent…");
    expect(screen.getByTestId("sea-voyage-search")).toBeInTheDocument();

    // The next poll (1.5 s) finds a match: an opponent appears on the horizon.
    await screen.findByText("Opponent found!", undefined, { timeout: 4000 });
    expect(screen.getByTestId("sea-voyage-found")).toBeInTheDocument();

    // The race starts while its first article is still loading: the ship sets sail.
    await act(async () => {
      socket.dispatchEvent(new Event("open"));
    });
    await socket.push("MATCH_STARTED", { startPageId: 1, targetPageId: 9 });
    expect(screen.getByTestId("sea-voyage-sail")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Starting your race…");

    release();
    await screen.findByRole("heading", { name: "Start" });
    expect(screen.queryByTestId("sea-voyage-sail")).toBeNull();
  });
});

describe("QuickMatch move errors", () => {
  it("unfreezes the board when the server rejects a move", async () => {
    const socket = await startRace();
    fireEvent.click(within(screen.getByTestId("reader-article")).getByText("Mid"));
    const navigates = () => socket.sent.filter((f) => f.type === "NAVIGATE").length;
    expect(navigates()).toBe(1);
    // While a move is pending, further clicks are ignored...
    fireEvent.click(within(screen.getByTestId("reader-article")).getByText("Mid"));
    expect(navigates()).toBe(1);
    // ...until the server answers. An ERROR must release the board.
    await socket.push("ERROR", { code: "UPSTREAM_ERROR", message: "Failed to resolve link" });
    // ...and say why the click didn't move them.
    expect(screen.getByTestId("reader-notice")).toHaveTextContent("Wikipedia didn't answer in time");
    fireEvent.click(within(screen.getByTestId("reader-article")).getByText("Mid"));
    expect(navigates()).toBe(2);
  });

  it("jumps to the server's page when this screen fell behind", async () => {
    const socket = await startRace();
    fireEvent.click(within(screen.getByTestId("reader-article")).getByText("Mid"));
    await socket.push("ERROR", { code: "NAV_OUT_OF_SYNC", message: "x", currentPageId: 2, steps: 1 });
    await screen.findByRole("heading", { name: "Mid" });
    expect(await screen.findByTestId("reader-notice")).toHaveTextContent("a page behind");
  });

  it("does not blame the player's click for an error that isn't about a move", async () => {
    await startRace().then((socket) => socket.push("ERROR", { code: "BAD_MESSAGE", message: "x" }));
    expect(screen.queryByTestId("reader-notice")).toBeNull();
  });

  it("shows the error screen when the connection drops mid-race", async () => {
    const socket = await startRace();
    await act(async () => {
      socket.dispatchEvent(new Event("close"));
    });
    await screen.findByText("Could not start this mode. Please try again.");
  });

  it("shows the error screen when joining the queue is refused (no ticket)", async () => {
    const deps: QuickDeps = {
      getSession: vi.fn(async () => ({ userId: "u1", displayName: "Racer" })),
      matchJoin: vi.fn(async () => ({ error: "rate_limited" }) as never),
      matchPoll: vi.fn(),
      matchCancel: vi.fn(async () => {}),
      getArticle: vi.fn(),
      createSocket: vi.fn(),
    };
    render(
      <MemoryRouter>
        <QuickMatch deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByText("Could not start this mode. Please try again.");
    expect(deps.matchPoll).not.toHaveBeenCalled();
  });
});
