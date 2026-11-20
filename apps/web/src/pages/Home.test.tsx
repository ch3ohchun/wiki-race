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
  it("renders the five game modes (default English)", () => {
    renderHome();
    for (const label of [
      "Daily Challenge",
      "Friend Battle",
      "Quick Match",
      "Solo Challenge",
      "All Roads Lead to Politics",
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it("links the politics mode to its route", () => {
    renderHome();
    expect(screen.getByText("All Roads Lead to Politics").closest("a")).toHaveAttribute(
      "href",
      "/politics",
    );
  });

  it("switches the whole UI to zh-TW with no hardcoded English left", async () => {
    renderHome();
    fireEvent.click(screen.getByText("中文"));

    for (const label of ["每日挑戰", "好友對戰", "快速配對", "單人挑戰", "條條大路通政治"]) {
      expect(await screen.findByText(label)).toBeInTheDocument();
    }
    expect(screen.queryByText("Daily Challenge")).toBeNull();
    expect(screen.queryByText("All Roads Lead to Politics")).toBeNull();
  });
});
