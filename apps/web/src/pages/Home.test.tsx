import { render, screen } from "@testing-library/react";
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
  it("renders the five game modes", () => {
    renderHome();
    for (const label of ["每日挑戰", "好友對戰", "快速配對", "單人挑戰", "條條大路通政治"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it("links the politics mode to its route", () => {
    renderHome();
    expect(screen.getByText("條條大路通政治").closest("a")).toHaveAttribute("href", "/politics");
  });

  it("links each mode to its route", () => {
    renderHome();
    expect(screen.getByText("每日挑戰").closest("a")).toHaveAttribute("href", "/daily");
    expect(screen.getByText("單人挑戰").closest("a")).toHaveAttribute("href", "/solo");
  });
});
