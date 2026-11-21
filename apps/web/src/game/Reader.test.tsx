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
    expect(onNavigate).toHaveBeenCalledWith("Science", "Science");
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

  it("shows steps, target and timer", () => {
    renderReader();
    expect(screen.getByTestId("reader-steps")).toHaveTextContent("2");
    expect(screen.getByTestId("reader-target")).toHaveTextContent("Politics");
    expect(screen.getByTestId("reader-timer")).toHaveTextContent("01:05");
  });
});
