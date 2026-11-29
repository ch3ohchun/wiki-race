import { fireEvent, render, screen, within } from "@testing-library/react";
import { SUPPORTED_LOCALES, resources } from "@wikirace/i18n";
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

/** Where the mode cards lead, without their ?wiki=. */
function modeLinks(): string[] {
  return Array.from(document.querySelectorAll('a[href*="?wiki="]'), (a) => a.getAttribute("href")!.split("?")[0]!);
}

describe("Home", () => {
  it("renders the two modes (default English), afloat below the ship's horizon", () => {
    renderHome();
    for (const label of ["Daily Challenge", "Solo Challenge"]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(modeLinks()).toEqual(["/daily", "/solo"]);
    expect(screen.getByTestId("home-sea")).toBeInTheDocument();
  });

  it("offers no Politics (眾潮所向) in any language", async () => {
    renderHome();
    for (const locale of SUPPORTED_LOCALES) {
      const { modes } = resources[locale].translation;
      fireEvent.change(screen.getByRole("combobox"), { target: { value: locale } });
      await screen.findByText(modes.solo.title);
      expect(screen.queryByText(modes.politics.title), locale).toBeNull();
      expect(modeLinks(), locale).toEqual(["/daily", "/solo"]);
    }
    expect(document.querySelector('a[href^="/politics"]')).toBeNull();
    localStorage.removeItem("wikirace:locale");
  });

  it("does not list the unlisted Custom Daily (每日客製) — it's reached only by secret link", () => {
    renderHome();
    expect(screen.queryByText("Daily Twist")).toBeNull();
    expect(document.querySelector('a[href^="/custom"]')).toBeNull();
  });

  it("offers no head-to-head mode for now: neither Quick Match nor the Friend room", () => {
    renderHome();
    expect(screen.queryByText("Quick Match")).toBeNull();
    expect(screen.queryByText("Friend Battle")).toBeNull();
    expect(document.querySelector('a[href^="/quick"]')).toBeNull();
  });

  it("opens the animated how-to-play guide from the top bar or under the written rules", () => {
    renderHome();
    fireEvent.click(screen.getByRole("button", { name: "How to play" }));
    expect(screen.getByRole("dialog", { name: "How to play" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Watch how it works" }));
    expect(screen.getByRole("dialog", { name: "How to play" })).toBeInTheDocument();
  });

  it("defaults mode links to English Wikipedia", () => {
    renderHome();
    expect(screen.getByText("Daily Challenge").closest("a")).toHaveAttribute("href", "/daily?wiki=en");
  });

  it("lists every language in its own script in one menu", () => {
    renderHome();
    const options = within(screen.getByRole("combobox")).getAllByRole("option");
    expect(options.map((o) => o.getAttribute("value"))).toEqual([...SUPPORTED_LOCALES]);
    expect(options.map((o) => o.textContent)).toContain("日本語");
    expect(screen.getByRole("combobox")).toHaveValue("en");
  });

  it("one language choice switches the UI and Wikipedia language together, and is remembered", async () => {
    renderHome();

    // 繁體中文 → Traditional UI + zh-tw Wikipedia links.
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "zh-TW" } });
    const soloTw = await screen.findByText("單人挑戰");
    expect(soloTw.closest("a")).toHaveAttribute("href", "/solo?wiki=zh-tw");
    expect(screen.queryByText("Solo Challenge")).toBeNull();
    expect(localStorage.getItem("wikirace:locale")).toBe("zh-TW");

    // 日本語 → Japanese UI + Japanese Wikipedia, and <html lang> follows.
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "ja" } });
    const soloJa = await screen.findByText("ソロチャレンジ");
    expect(soloJa.closest("a")).toHaveAttribute("href", "/solo?wiki=ja");
    expect(screen.getByRole("combobox")).toHaveValue("ja");
    expect(document.documentElement.lang).toBe("ja");

    localStorage.removeItem("wikirace:locale");
  });

  it("keeps the name in this browser and says where it shows", () => {
    renderHome();
    const field = screen.getByRole("textbox", { name: /Your name/ });
    expect(field).toHaveAccessibleDescription(
      "Shown next to your results on the rankings. It stays in this browser.",
    );
    fireEvent.change(field, { target: { value: "Mei" } });
    expect(JSON.parse(localStorage.getItem("wikirace:me") ?? "{}")).toMatchObject({ name: "Mei" });
    localStorage.clear();
  });
});
