import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../i18n";
import { HowToPlay, HowToPlayButton } from "./HowToPlay";

const caption = () => screen.getByTestId("guide-caption");
/** What the browser does when the current scene's progress bar has filled. */
const finishScene = () => fireEvent.animationEnd(screen.getByTestId("guide-progress-now"));

describe("HowToPlay", () => {
  beforeEach(() => {
    localStorage.removeItem("wikirace:guide-seen");
  });

  it("opens as a dialog from its button and steps through the four scenes", () => {
    render(<HowToPlayButton />);
    fireEvent.click(screen.getByRole("button", { name: "How to play" }));

    expect(screen.getByRole("dialog", { name: "How to play" })).toHaveAttribute("open");
    expect(caption()).toHaveTextContent("1 / 4");
    expect(caption()).toHaveTextContent("Know where you're headed");

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(caption()).toHaveTextContent("Tap blue links to move");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(caption()).toHaveTextContent("Know where you're headed");

    // The progress bars jump straight to a scene.
    fireEvent.click(screen.getByRole("button", { name: "Page 4 of 4" }));
    expect(caption()).toHaveTextContent("Reach the target to finish");
    expect(screen.getByRole("button", { name: "Page 4 of 4" })).toHaveAttribute("aria-current", "step");

    fireEvent.click(screen.getByRole("button", { name: "Got it, let's race!" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("plays on by itself, one scene after another, and stops at the last", () => {
    render(<HowToPlay onClose={() => {}} />);
    finishScene();
    expect(caption()).toHaveTextContent("2 / 4");
    finishScene();
    finishScene();
    expect(caption()).toHaveTextContent("4 / 4");
    finishScene();
    expect(caption()).toHaveTextContent("4 / 4");
  });

  it("acts out the example race: the steps count up and the clock runs until the finish", () => {
    vi.useFakeTimers();
    render(<HowToPlay onClose={() => {}} />);
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByTestId("guide-clock")).toHaveTextContent("00:03");

    fireEvent.click(screen.getByRole("button", { name: "Page 4 of 4" }));
    expect(screen.getByTestId("guide")).toHaveTextContent("2 steps · 00:18");
    act(() => vi.advanceTimersByTime(5000));
    expect(screen.getByTestId("guide-clock")).toHaveTextContent("00:18"); // stopped at the finish
    vi.useRealTimers();
  });

  it("can be paused: the clock stops and the animation holds still", () => {
    vi.useFakeTimers();
    render(<HowToPlay onClose={() => {}} />);
    act(() => vi.advanceTimersByTime(2000));
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByTestId("guide-clock")).toHaveTextContent("00:02");
    expect(screen.getByTestId("guide").firstElementChild).toHaveAttribute("data-paused");

    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByTestId("guide-clock")).toHaveTextContent("00:03");
    vi.useRealTimers();
  });

  it("steps with the arrow keys, and closes on Escape or a click outside the panel", () => {
    const onClose = vi.fn();
    render(<HowToPlay onClose={onClose} />);
    const dialog = screen.getByRole("dialog");

    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    expect(caption()).toHaveTextContent("2 / 4");
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    expect(caption()).toHaveTextContent("1 / 4");

    fireEvent.click(screen.getByRole("button", { name: "Next" })); // inside: not a close
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(dialog); // the dim backdrop around the panel
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("locks the page's scrolling while open, and gives focus back to its button after", () => {
    render(<HowToPlayButton />);
    const button = screen.getByRole("button", { name: "How to play" });
    button.focus();
    fireEvent.click(button);
    expect(document.documentElement.style.overflow).toBe("hidden");

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.documentElement.style.overflow).toBe("");
    expect(button).toHaveFocus();
  });

  it("glows for newcomers until the guide has been opened once, from any of its buttons", () => {
    render(
      <>
        <HowToPlayButton />
        <HowToPlayButton tone="link" label="Watch how it works" />
      </>,
    );
    const button = screen.getByRole("button", { name: "How to play" });
    expect(button).toHaveClass("guide-open--new");
    fireEvent.click(screen.getByRole("button", { name: "Watch how it works" }));
    expect(button).not.toHaveClass("guide-open--new");
    expect(localStorage.getItem("wikirace:guide-seen")).toBe("1");
  });

  it("is still pictures stepped by hand when the device asks for less motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), media: query }));
    render(<HowToPlay onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(caption()).toHaveTextContent("2 / 4");
    vi.unstubAllGlobals();
  });

  it("speaks the player's language, example race included", async () => {
    await i18n.changeLanguage("zh-TW");
    render(<HowToPlay onClose={() => {}} />);
    expect(screen.getByRole("dialog", { name: "玩法說明" })).toBeInTheDocument();
    expect(caption()).toHaveTextContent("看清楚目標");
    expect(screen.getByTestId("guide")).toHaveTextContent("帆船");
    expect(screen.getByTestId("guide")).toHaveTextContent("政治");
  });
});
