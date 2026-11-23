import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { _resetPrefetch, prefetch } from "../game/prefetch";
import type { Article } from "../game/types";
import { Play, type PlayDeps } from "./Play";

const start: Article = {
  pageId: 1,
  language: "en",
  title: "Start",
  html: '<a href="./Mid">Mid</a>',
  links: ["Mid"],
  revisionId: 1,
  redirectedFrom: null,
};
const mid: Article = {
  pageId: 2,
  language: "en",
  title: "Mid",
  html: '<a href="./Politics">Politics</a>',
  links: ["Politics"],
  revisionId: 1,
  redirectedFrom: null,
};

function makeDeps(): PlayDeps {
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
    getArticle: vi.fn(async (_lang: string, id: number) => (id === 2 ? mid : start)),
    navigate: vi.fn(async (_room: string, move: { toTitle: string }) =>
      move.toTitle === "Mid"
        ? { type: "NAVIGATION_ACK", payload: { steps: 1, currentPageId: 2 } }
        : { type: "NAVIGATION_ACK", payload: { steps: 2, currentPageId: 9 } },
    ),
    getPercentile: vi.fn(async () => null),
  };
}

function reader() {
  return within(screen.getByTestId("reader-article"));
}

/** The share card's SVG source, from the result screen's preview image. */
function cardSvg(): string {
  const src = screen.getByAltText("share card").getAttribute("src") ?? "";
  return decodeURIComponent(src.split(",").slice(1).join(","));
}

/** Play Start → Mid → Politics to the finish screen. */
async function playToFinish() {
  await screen.findByRole("heading", { name: "Start" });
  fireEvent.click(reader().getByText("Mid"));
  await screen.findByRole("heading", { name: "Mid" });
  fireEvent.click(reader().getByText("Politics"));
  await screen.findByText("You reached the target!");
}

describe("Play (live single-player loop)", () => {
  it("starts a match, renders the article, walks to the target, and finishes", async () => {
    const deps = makeDeps();
    render(
      <MemoryRouter>
        <Play mode="solo" deps={deps} />
      </MemoryRouter>,
    );

    // First article rendered.
    await screen.findByRole("heading", { name: "Start" });
    expect(deps.ensureSession).toHaveBeenCalled();
    expect(deps.startMatch).toHaveBeenCalledWith("solo", "en");

    // Click the legal in-article link → loads the next article.
    fireEvent.click(reader().getByText("Mid"));
    await screen.findByRole("heading", { name: "Mid" });

    // Click the target link → finish screen.
    fireEvent.click(reader().getByText("Politics"));
    await screen.findByText("You reached the target!");
    expect(screen.getByText(/2 steps/)).toBeInTheDocument();
    // Reaching the target brings the ship into port.
    expect(screen.getByTestId("sea-arrive")).toBeInTheDocument();
    expect(screen.queryByTestId("sea-anchor")).toBeNull();

    // The result screen lists the path the player took, ending at the target.
    const path = screen.getByTestId("result-path");
    expect(path).toHaveTextContent("Start");
    expect(path).toHaveTextContent("Mid");
    expect(path).toHaveTextContent("Politics");
    // A solo card draws the stops between.
    expect(cardSvg()).toContain(">Mid</text>");
  });

  it("records the article a link leads to, not the link's text", async () => {
    // A piped link: it reads "Politics" but leads to Political Marxism, so the
    // target isn't reached yet, and the path must not pretend it was.
    const marxism: Article = {
      ...mid,
      pageId: 3,
      title: "Political Marxism",
      html: '<a href="./Politics">Politics</a>',
      links: ["Politics"],
    };
    const tricky: Article = { ...start, html: '<a href="./Political_Marxism">Politics</a>', links: ["Political Marxism"] };
    const deps = makeDeps();
    deps.getArticle = vi.fn(async (_lang: string, id: number) => (id === 3 ? marxism : tricky));
    deps.navigate = vi.fn(async (_room: string, move: { toTitle: string }) =>
      move.toTitle === "Political Marxism"
        ? { type: "NAVIGATION_ACK", payload: { steps: 1, currentPageId: 3 } }
        : { type: "NAVIGATION_ACK", payload: { steps: 2, currentPageId: 9 } },
    );
    render(
      <MemoryRouter>
        <Play mode="politics" deps={deps} />
      </MemoryRouter>,
    );

    await screen.findByRole("heading", { name: "Start" });
    fireEvent.click(reader().getByText("Politics"));
    await screen.findByRole("heading", { name: "Political Marxism" });
    fireEvent.click(reader().getByText("Politics"));
    await screen.findByText("You reached the target!");

    expect(screen.getByTestId("result-path")).toHaveTextContent("Start → Political Marxism → Politics");
    expect(cardSvg()).toContain(">Political Marxism</text>");
  });

  it("keeps the Daily's route off the share card, but not off your own result screen", async () => {
    const deps = makeDeps();
    render(
      <MemoryRouter>
        <Play mode="daily" deps={deps} />
      </MemoryRouter>,
    );
    await playToFinish();

    expect(screen.getByTestId("result-path")).toHaveTextContent("Mid");
    const svg = cardSvg();
    expect(svg).not.toContain("Mid<");
    expect(svg).toContain("Hidden stops: 1");
    expect(svg).toContain(">Start</text>");
    expect(svg).toContain(">Politics</text>");
  });

  it("shows a ghost of your past-best run on the same route", async () => {
    localStorage.clear();
    // Seed a best run for this exact puzzle (solo / en / start 1 → target 9).
    localStorage.setItem(
      "wikirace:ghost:solo:en:1:9",
      JSON.stringify({ steps: 2, path: [{ toPageId: 9, relativeMs: 999_000 }] }),
    );
    const deps = makeDeps();
    render(
      <MemoryRouter>
        <Play mode="solo" deps={deps} />
      </MemoryRouter>,
    );

    await screen.findByRole("heading", { name: "Start" });
    // The ghost replays from step 0 immediately; the HUD shows its pace + final.
    const ghost = await screen.findByTestId("reader-ghost");
    expect(ghost).toHaveTextContent("0");
    expect(ghost).toHaveTextContent("2");
    localStorage.clear();
  });

  it("offers the how-to-play guide in the top bar during the race", async () => {
    render(
      <MemoryRouter>
        <Play mode="solo" deps={makeDeps()} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Start" });
    fireEvent.click(screen.getByRole("button", { name: "How to play" }));
    expect(screen.getByRole("dialog", { name: "How to play" })).toBeInTheDocument();
    expect(screen.getByTestId("reader-article")).toBeInTheDocument(); // the race goes on underneath
  });

  it("lets the player give up (two-step) and shows the target", async () => {
    const deps = makeDeps();
    render(
      <MemoryRouter>
        <Play mode="solo" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Start" });

    // First click arms the confirm; the game is still going.
    fireEvent.click(screen.getByTestId("reader-giveup"));
    expect(screen.getByTestId("reader-giveup")).toHaveTextContent("Confirm?");
    expect(screen.getByTestId("reader-article")).toBeInTheDocument();

    // Second click gives up → reveals the target, no celebration: the ship stays at anchor.
    fireEvent.click(screen.getByTestId("reader-giveup"));
    await screen.findByText(/You gave up/);
    expect(screen.getByText(/Politics/)).toBeInTheDocument();
    expect(screen.getByTestId("sea-anchor")).toBeInTheDocument();
    expect(screen.queryByTestId("sea-arrive")).toBeNull();
    expect(deps.navigate).not.toHaveBeenCalled();
  });

  it("shows the ship setting sail while the race loads", async () => {
    const deps = makeDeps();
    let release: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      release = resolve;
    });
    const startMatch = deps.startMatch;
    deps.startMatch = vi.fn(async (...args: Parameters<PlayDeps["startMatch"]>) => {
      await started;
      return startMatch(...args);
    });
    render(
      <MemoryRouter>
        <Play mode="solo" deps={deps} />
      </MemoryRouter>,
    );

    expect(await screen.findByRole("status")).toHaveTextContent("Starting your race…");
    expect(screen.getByTestId("sea-voyage-sail")).toBeInTheDocument();

    release();
    await screen.findByRole("heading", { name: "Start" });
    expect(screen.queryByTestId("sea-voyage-sail")).toBeNull();
  });

  it("shows an error state when starting the mode fails", async () => {
    const deps = makeDeps();
    deps.startMatch = vi.fn(async () => {
      throw Object.assign(new Error("x"), { name: "ApiError", code: "politics_unavailable", status: 404 });
    });
    render(
      <MemoryRouter>
        <Play mode="politics" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByText("Could not start this mode. Please try again.");
  });

  it("undoes the optimistic render when the move request fails (no desync)", async () => {
    _resetPrefetch();
    // Warm "Mid" so the click renders it optimistically before the server answers.
    await prefetch("en", "Mid", (async () => ({ ok: true, json: async () => mid }) as unknown as Response) as unknown as typeof fetch);
    const deps = makeDeps();
    deps.navigate = vi.fn(async () => {
      throw new SyntaxError("Unexpected token 'E', \"Error 1027\" is not valid JSON");
    });
    render(
      <MemoryRouter>
        <Play mode="solo" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Start" });
    fireEvent.click(reader().getByText("Mid"));
    // Retried (same action) before giving up...
    await vi.waitFor(() => expect(deps.navigate).toHaveBeenCalledTimes(4), { timeout: 6000 });
    // ...then rolled back to the article the server last confirmed.
    await screen.findByRole("heading", { name: "Start" });
    expect(screen.queryByRole("heading", { name: "Mid" })).toBeNull();
    _resetPrefetch();
  }, 10_000);

  it("renders the server-bundled start article without fetching it", async () => {
    const deps = makeDeps();
    deps.startMatch = vi.fn(async () => ({
      roomId: "r",
      matchId: "m",
      startPageId: 1,
      targetPageId: 9,
      wikiLanguage: "en",
      targetTitle: "Politics",
      startArticle: start,
    }));
    render(
      <MemoryRouter>
        <Play mode="daily" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Start" });
    expect(deps.getArticle).not.toHaveBeenCalled();
  });

  it("retries loading the next article after an accepted move (no desync on a blip)", async () => {
    _resetPrefetch();
    const deps = makeDeps();
    let failures = 1;
    deps.getArticle = vi.fn(async (_lang: string, id: number) => {
      if (id === 2 && failures > 0) {
        failures -= 1;
        throw new Error("blip");
      }
      return id === 2 ? mid : start;
    });
    render(
      <MemoryRouter>
        <Play mode="solo" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Start" });
    fireEvent.click(reader().getByText("Mid"));
    await screen.findByRole("heading", { name: "Mid" }, { timeout: 3000 });
  });

  it("retries a move whose response was lost, with the same actionId", async () => {
    _resetPrefetch();
    const deps = makeDeps();
    const actionIds: string[] = [];
    let calls = 0;
    deps.navigate = vi.fn(async (_room: string, move: { actionId?: string }) => {
      actionIds.push(move.actionId ?? "");
      calls += 1;
      if (calls === 1) throw new TypeError("Failed to fetch"); // reached the server? unknown
      return { type: "NAVIGATION_ACK", payload: { steps: 1, currentPageId: 2 } };
    });
    render(
      <MemoryRouter>
        <Play mode="solo" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Start" });
    fireEvent.click(reader().getByText("Mid"));
    await screen.findByRole("heading", { name: "Mid" }, { timeout: 3000 });
    expect(actionIds).toHaveLength(2);
    expect(actionIds[0]).not.toBe("");
    expect(actionIds[1]).toBe(actionIds[0]);
  });

  it("tells a link that leads back to this article apart, without a step or a request", async () => {
    _resetPrefetch();
    // "Mid" here is a redirect to the Start article itself (like 鋼印 on 印章).
    await prefetch("en", "Mid", (async () => ({ ok: true, json: async () => start }) as unknown as Response) as unknown as typeof fetch);
    const deps = makeDeps();
    render(
      <MemoryRouter>
        <Play mode="solo" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Start" });
    fireEvent.click(reader().getByText("Mid"));
    expect(await screen.findByTestId("reader-notice")).toHaveTextContent("That link leads back to this same article");
    expect(deps.navigate).not.toHaveBeenCalled();
    expect(screen.getByTestId("reader-steps")).toHaveTextContent("0");
    _resetPrefetch();
  });

  it("says so when the server finds the link leads back to this article", async () => {
    _resetPrefetch();
    const deps = makeDeps();
    deps.navigate = vi.fn(async () => ({
      type: "ERROR",
      payload: { code: "NAV_SAME_PAGE", message: "Navigation rejected (same_page)", currentPageId: 1, steps: 0 },
    }));
    render(
      <MemoryRouter>
        <Play mode="solo" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Start" });
    fireEvent.click(reader().getByText("Mid"));
    expect(await screen.findByTestId("reader-notice")).toHaveTextContent("That link leads back to this same article");
    expect(screen.getByRole("heading", { name: "Start" })).toBeInTheDocument();
    expect(screen.getByTestId("reader-steps")).toHaveTextContent("0");
  });

  it("shows the official time the server recorded, not this screen's own clock", async () => {
    const deps = makeDeps();
    deps.navigate = vi.fn(async (_room: string, move: { toTitle: string }) =>
      move.toTitle === "Mid"
        ? { type: "NAVIGATION_ACK", payload: { steps: 1, currentPageId: 2 } }
        : { type: "NAVIGATION_ACK", payload: { steps: 2, currentPageId: 9, elapsedMs: 75_000 } },
    );
    render(
      <MemoryRouter>
        <Play mode="solo" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Start" });
    fireEvent.click(reader().getByText("Mid"));
    await screen.findByRole("heading", { name: "Mid" });
    fireEvent.click(reader().getByText("Politics"));
    await screen.findByText("You reached the target!");
    expect(screen.getByText("2 steps · 01:15")).toBeInTheDocument();
  });

  it("says why a move was rejected and stays on the page", async () => {
    const deps = makeDeps();
    deps.navigate = vi.fn(async () => ({
      type: "ERROR",
      payload: { code: "UNRESOLVED_LINK", message: "Could not resolve link" },
    }));
    render(
      <MemoryRouter>
        <Play mode="solo" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Start" });
    fireEvent.click(reader().getByText("Mid"));
    expect(await screen.findByTestId("reader-notice")).toHaveTextContent(
      "That article doesn't exist on Wikipedia",
    );
    expect(screen.getByRole("heading", { name: "Start" })).toBeInTheDocument();
  });

  it("retries a move the server couldn't check (Wikipedia busy), with the same actionId", async () => {
    _resetPrefetch();
    const deps = makeDeps();
    const actionIds: string[] = [];
    deps.navigate = vi.fn(async (_room: string, move: { actionId?: string }) => {
      actionIds.push(move.actionId ?? "");
      return actionIds.length === 1
        ? { type: "ERROR", payload: { code: "UPSTREAM_ERROR", message: "Failed to load page links" } }
        : { type: "NAVIGATION_ACK", payload: { steps: 1, currentPageId: 2 } };
    });
    render(
      <MemoryRouter>
        <Play mode="solo" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Start" });
    fireEvent.click(reader().getByText("Mid"));
    await screen.findByRole("heading", { name: "Mid" }, { timeout: 3000 });
    expect(actionIds).toHaveLength(2);
    expect(actionIds[1]).toBe(actionIds[0]);
  });

  it("jumps to where the server has the player when this screen fell behind", async () => {
    _resetPrefetch();
    const deps = makeDeps();
    deps.navigate = vi.fn(async () => ({
      type: "ERROR",
      payload: { code: "NAV_OUT_OF_SYNC", message: "x", currentPageId: 2, steps: 1 },
    }));
    render(
      <MemoryRouter>
        <Play mode="solo" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Start" });
    fireEvent.click(reader().getByText("Mid"));
    await screen.findByRole("heading", { name: "Mid" });
    expect(screen.getByTestId("reader-steps")).toHaveTextContent("1");
    expect(await screen.findByTestId("reader-notice")).toHaveTextContent("a page behind");
  });

  it("shows a time's-up screen when the server has already ended the game", async () => {
    const deps = makeDeps();
    deps.startMatch = vi.fn(async () => ({
      roomId: "r",
      matchId: "m",
      startPageId: 1,
      targetPageId: 9,
      wikiLanguage: "en",
      startTitle: "Start",
      targetTitle: "Politics",
      limitMs: 30 * 60_000,
    }));
    deps.navigate = vi.fn(async () => ({
      type: "ERROR",
      payload: { code: "NO_MATCH", message: "No match in progress" },
    }));
    render(
      <MemoryRouter>
        <Play mode="solo" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Start" });
    fireEvent.click(reader().getByText("Mid"));
    expect(await screen.findByRole("heading", { name: /Time's up/ })).toHaveTextContent("Politics");
    expect(screen.getByText(/at most 30 minutes/)).toBeInTheDocument();
  });

  it("ends the game on its own when the time limit runs out", async () => {
    const deps = makeDeps();
    deps.startMatch = vi.fn(async () => ({
      roomId: "r",
      matchId: "m",
      startPageId: 1,
      targetPageId: 9,
      wikiLanguage: "en",
      startTitle: "Start",
      targetTitle: "Politics",
      limitMs: 300,
    }));
    render(
      <MemoryRouter>
        <Play mode="solo" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Start" });
    await screen.findByRole("heading", { name: /Time's up/ }, { timeout: 3000 });
    expect(deps.navigate).not.toHaveBeenCalled();
  });

  it("unfreezes the board when the response has no payload (401/429)", async () => {
    const deps = makeDeps();
    deps.navigate = vi.fn(async () => ({ error: "rate_limited" }) as never);
    render(
      <MemoryRouter>
        <Play mode="solo" deps={deps} />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Start" });
    fireEvent.click(reader().getByText("Mid"));
    await screen.findByTestId("reader-notice");
    fireEvent.click(reader().getByText("Mid"));
    await vi.waitFor(() => expect(deps.navigate).toHaveBeenCalledTimes(2));
  });
});
