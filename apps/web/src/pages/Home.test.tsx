import { fireEvent, render, screen, within } from "@testing-library/react";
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

  it("links a mode to its route carrying the selected Wikipedia language", () => {
    renderHome();
    expect(screen.getByText("All Roads Lead to Politics").closest("a")).toHaveAttribute(
      "href",
      "/politics?wiki=en",
    );
    // Switch the Wikipedia content language → links carry the variant code.
    const wikiNav = screen.getByRole("navigation", { name: "Wikipedia" });
    fireEvent.click(within(wikiNav).getByText("繁體"));
    expect(screen.getByText("Solo Challenge").closest("a")).toHaveAttribute(
      "href",
      "/solo?wiki=zh-tw",
    );
  });

  it("switches the UI locale to zh-TW with no hardcoded English left in the mode cards", async () => {
    renderHome();
    const uiNav = screen.getByRole("navigation", { name: "Language" });
    fireEvent.click(within(uiNav).getByText("中文"));

    for (const label of ["每日挑戰", "快速配對", "單人挑戰", "條條大路通政治"]) {
      expect(await screen.findByText(label)).toBeInTheDocument();
    }
    expect(screen.queryByText("Daily Challenge")).toBeNull();
    expect(screen.queryByText("All Roads Lead to Politics")).toBeNull();
  });
});
