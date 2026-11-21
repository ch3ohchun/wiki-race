import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { Home } from "./Home";

function renderHome() {
  return render(
    <MemoryRouter>
      <Home />
    </MemoryRouter>,
  );
}

describe("Home", () => {
  it("renders the four modes (default English)", () => {
    renderHome();
    for (const label of [
      "Daily Challenge",
      "Quick Match",
      "Solo Challenge",
      "All Roads Lead to Politics",
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it("offers Quick Match but not the private Friend room", () => {
    renderHome();
    expect(screen.getByText("Quick Match")).toBeInTheDocument();
    expect(screen.queryByText("Friend Battle")).toBeNull();
  });

  it("defaults mode links to English Wikipedia", () => {
    renderHome();
    expect(screen.getByText("All Roads Lead to Politics").closest("a")).toHaveAttribute(
      "href",
      "/politics?wiki=en",
    );
  });

  it("one language choice switches the UI and Wikipedia language together", async () => {
    renderHome();

    // 繁體 → Traditional UI + zh-tw Wikipedia links.
    fireEvent.click(screen.getByText("繁體"));
    const soloTw = await screen.findByText("單人挑戰");
    expect(soloTw.closest("a")).toHaveAttribute("href", "/solo?wiki=zh-tw");
    expect(screen.queryByText("Solo Challenge")).toBeNull();

    // 简体 → Simplified UI + zh-cn Wikipedia links.
    fireEvent.click(screen.getByText("简体"));
    const soloCn = await screen.findByText("单人挑战");
    expect(soloCn.closest("a")).toHaveAttribute("href", "/solo?wiki=zh-cn");
  });
});
