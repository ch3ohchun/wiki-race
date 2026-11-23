import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Reader } from "./Reader";
import type { Article } from "./types";

const article: Article = {
  pageId: 100,
  revisionId: 1,
  language: "en",
  title: "Philosophy",
  html: `<p>
    <a href="./Science">Science</a>
    <a href="./Nope">Nope</a>
    <a href="https://example.com">External</a>
    <a href="./Category:Thought">Category</a>
  </p>`,
  links: ["Science"], // only Science is a legal move
  redirectedFrom: null,
};

function renderReader(onNavigate = vi.fn()) {
  render(
    <Reader
      article={article}
      targetTitle="Politics"
      steps={2}
      elapsedMs={65_000}
      onNavigate={onNavigate}
    />,
  );
  return onNavigate;
}

describe("Reader", () => {
  it("emits NAVIGATE for a legal snapshot link", () => {
    const onNavigate = renderReader();
    fireEvent.click(screen.getByText("Science"));
    expect(onNavigate).toHaveBeenCalledWith("Science");
  });

  it("credits the article, its license, and says it was adapted", () => {
    renderReader();
    const footer = screen.getByTestId("reader-attribution");
    expect(footer).toHaveTextContent("Philosophy");
    expect(footer).toHaveTextContent("CC BY-SA 4.0");
    expect(footer).toHaveTextContent("modified for the game");
    // No images in this article, so no image credit line.
    expect(footer).not.toHaveTextContent("Wikimedia Commons");
  });

  it("opens an image's file page (author and license) in a new tab, without moving", () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const onNavigate = vi.fn();
    render(
      <Reader
        article={{
          ...article,
          html: '<a href="./File:Ship.jpg"><img src="//upload.wikimedia.org/wikipedia/commons/a/ab/Ship.jpg" alt="A ship"></a>',
          links: [],
        }}
        targetTitle="Politics"
        steps={0}
        elapsedMs={0}
        onNavigate={onNavigate}
      />,
    );
    fireEvent.click(screen.getByAltText("A ship"));
    expect(open).toHaveBeenCalledWith("https://en.wikipedia.org/wiki/File%3AShip.jpg", "_blank", "noopener,noreferrer");
    expect(onNavigate).not.toHaveBeenCalled();
    expect(screen.getByTestId("reader-attribution")).toHaveTextContent("Wikimedia Commons");
    open.mockRestore();
  });

  it("sails the little ship along the line under the header only while loading", () => {
    const props = { article, targetTitle: "Politics", steps: 2, elapsedMs: 0, onNavigate: vi.fn() };
    const { rerender } = render(<Reader {...props} />);
    expect(screen.getByTestId("reader-loading-line")).toBeInTheDocument();
    expect(screen.queryByTestId("reader-loading-ship")).toBeNull();

    rerender(<Reader {...props} loading />);
    expect(screen.getByTestId("reader-loading-ship")).toBeInTheDocument();

    rerender(<Reader {...props} loading={false} />);
    expect(screen.queryByTestId("reader-loading-ship")).toBeNull();
  });

  it("blocks a link that is not in the snapshot", () => {
    const onNavigate = renderReader();
    fireEvent.click(screen.getByText("Nope"));
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("blocks an external link", () => {
    const onNavigate = renderReader();
    fireEvent.click(screen.getByText("External"));
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("blocks a namespaced (Category) link", () => {
    const onNavigate = renderReader();
    fireEvent.click(screen.getByText("Category"));
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("says what the target is on one line, and opens to the whole sentence and its source", () => {
    const summary = "Politics is the set of activities that are associated with making decisions in groups.";
    render(
      <Reader
        article={article}
        targetTitle="Politics"
        targetSummary={summary}
        steps={0}
        elapsedMs={0}
        onNavigate={vi.fn()}
      />,
    );
    const about = screen.getByTestId("reader-target-about");
    const toggle = screen.getByRole("button", { name: /^About the target:\s*Politics is the set of activities/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(about.querySelector(".line-clamp-1")).not.toBeNull();
    expect(screen.queryByRole("link", { name: "Politics" })).toBeNull();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(about.querySelector(".line-clamp-1")).toBeNull();
    expect(about).toHaveTextContent("From Wikipedia: Politics");
    expect(screen.getByRole("link", { name: "Politics" })).toHaveAttribute(
      "href",
      "https://en.wikipedia.org/wiki/Politics",
    );
  });

  it("shows no summary bar when the target's summary isn't known", () => {
    renderReader();
    expect(screen.queryByTestId("reader-target-about")).toBeNull();
  });

  it("shows steps, target and time, each under its own label", () => {
    renderReader();
    expect(screen.getByTestId("reader-steps")).toHaveTextContent("Steps2");
    expect(screen.getByTestId("reader-target")).toHaveTextContent("TargetPolitics");
    expect(screen.getByTestId("reader-timer")).toHaveTextContent("01:05");
    expect(screen.getByText("Time")).toBeInTheDocument();
    // A long target wraps to two lines at most; the full title stays on hover.
    expect(screen.getByTitle("Politics")).toHaveTextContent("Politics");
  });

  it("gives up in two taps: the flag, then the question that confirms it", () => {
    const onGiveUp = vi.fn();
    render(
      <Reader
        article={article}
        targetTitle="Politics"
        steps={0}
        elapsedMs={0}
        onNavigate={vi.fn()}
        onGiveUp={onGiveUp}
      />,
    );
    const button = screen.getByRole("button", { name: "Give up" });
    fireEvent.click(button);
    expect(onGiveUp).not.toHaveBeenCalled();
    expect(button).toHaveAccessibleName("Confirm?");
    fireEvent.click(button);
    expect(onGiveUp).toHaveBeenCalledTimes(1);
  });

  describe("prefetch", () => {
    // 8 distinct legal links, each appearing once, plus a duplicate of the first.
    const titles = ["L1", "L2", "L3", "L4", "L5", "L6", "L7", "L8"];
    const many: Article = {
      ...article,
      html: titles.map((t) => `<a href="./${t}">${t}</a>`).join(" ") + ' <a href="./L1">again</a>',
      links: titles,
    };

    /** Minimal IntersectionObserver stand-in the test can drive. */
    class FakeObserver {
      static last: FakeObserver | null = null;
      observed = new Set<Element>();
      constructor(private readonly cb: IntersectionObserverCallback) {
        FakeObserver.last = this;
      }
      observe(el: Element) {
        this.observed.add(el);
      }
      unobserve(el: Element) {
        this.observed.delete(el);
      }
      disconnect() {
        this.observed.clear();
      }
      show(el: Element, visible = true) {
        this.cb(
          [{ target: el, isIntersecting: visible } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver,
        );
      }
    }

    function renderMany(onPrefetch: (title: string, urgent?: boolean) => void) {
      render(
        <Reader
          article={many}
          targetTitle="T"
          steps={0}
          elapsedMs={0}
          onNavigate={vi.fn()}
          onPrefetch={onPrefetch}
        />,
      );
    }

    it("warms the first 4 distinct legal links eagerly, and hovered links urgently", () => {
      vi.stubGlobal("IntersectionObserver", undefined);
      const onPrefetch = vi.fn();
      renderMany(onPrefetch);
      expect(onPrefetch.mock.calls.map((c) => c[0])).toEqual(["L1", "L2", "L3", "L4"]);
      fireEvent.mouseOver(screen.getByText("L7"));
      expect(onPrefetch).toHaveBeenLastCalledWith("L7", true);
      vi.unstubAllGlobals();
    });

    it("warms a link that stays in view, not one scrolled straight past", () => {
      vi.useFakeTimers();
      vi.stubGlobal("IntersectionObserver", FakeObserver);
      const onPrefetch = vi.fn();
      renderMany(onPrefetch);
      const io = FakeObserver.last!;
      // eager links aren't watched; the rest are
      expect([...io.observed].map((e) => e.textContent)).toEqual(["L5", "L6", "L7", "L8"]);

      const l5 = screen.getByText("L5");
      const l6 = screen.getByText("L6");
      io.show(l5); // stays visible
      io.show(l6);
      vi.advanceTimersByTime(200);
      io.show(l6, false); // scrolled past before the dwell time
      vi.advanceTimersByTime(1000);

      const warmed = onPrefetch.mock.calls.map((c) => c[0]);
      expect(warmed).toContain("L5");
      expect(warmed).not.toContain("L6");
      expect(io.observed.has(l5)).toBe(false); // warmed once, then unobserved
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });
  });

  it("says why a red link, an external link or a file can't be followed", () => {
    render(
      <Reader
        article={{
          ...article,
          html: `<p>
            <a href="/w/index.php?title=Nowhere&amp;action=edit&amp;redlink=1" class="new">Nowhere</a>
            <a href="https://example.com" class="external">Away</a>
            <a href="/wiki/File:Cat.jpg">Picture</a>
            <a href="#cite_note-1">[1]</a>
          </p>`,
          links: [],
        }}
        targetTitle="Politics"
        steps={0}
        elapsedMs={0}
        onNavigate={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText("[1]")); // a footnote: nothing to explain
    expect(screen.queryByTestId("reader-notice")).toBeNull();
    fireEvent.click(screen.getByText("Nowhere"));
    expect(screen.getByTestId("reader-notice")).toHaveTextContent("doesn't exist on Wikipedia yet");
    fireEvent.click(screen.getByText("Away"));
    expect(screen.getByTestId("reader-notice")).toHaveTextContent("Links outside Wikipedia");
    fireEvent.click(screen.getByText("Picture"));
    expect(screen.getByTestId("reader-notice")).toHaveTextContent("Only blue article links");
  });

  it("follows a 'Title: Subtitle' article when the server lists it as a link", () => {
    const onNavigate = vi.fn();
    render(
      <Reader
        article={{ ...article, html: '<a href="/wiki/Mission:_Impossible">MI</a>', links: ["Mission: Impossible"] }}
        targetTitle="Politics"
        steps={0}
        elapsedMs={0}
        onNavigate={onNavigate}
      />,
    );
    fireEvent.click(screen.getByText("MI"));
    expect(onNavigate).toHaveBeenCalledWith("Mission: Impossible");
  });

  it("shows the time left only once the limit is near", () => {
    const props = { article, targetTitle: "Politics", steps: 0, onNavigate: vi.fn(), limitMs: 30 * 60_000 };
    const { rerender } = render(<Reader {...props} elapsedMs={60_000} />);
    expect(screen.queryByTestId("reader-time-left")).toBeNull();
    rerender(<Reader {...props} elapsedMs={26 * 60_000} />);
    expect(screen.getByTestId("reader-time-left")).toHaveTextContent("04:00 left");
    // It takes the place of the "Time" label, and the clock turns red.
    expect(screen.queryByText("Time")).toBeNull();
    expect(screen.getByTestId("reader-timer")).toHaveClass("text-red-600");
  });
});
