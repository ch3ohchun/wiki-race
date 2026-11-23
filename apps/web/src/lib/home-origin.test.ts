import { describe, expect, it } from "vitest";
import { HOME_ORIGIN, movedTo } from "./home-origin";

describe("movedTo", () => {
  it("sends a page on the old address to the same page at home", () => {
    expect(movedTo("https://wikirace.ch3ohchun.workers.dev/")).toBe(`${HOME_ORIGIN}/`);
    expect(movedTo("https://wikirace.ch3ohchun.workers.dev/daily?wiki=zh-tw")).toBe(`${HOME_ORIGIN}/daily?wiki=zh-tw`);
    expect(movedTo("https://wikirace.ch3ohchun.workers.dev/custom/abc?wiki=ja#x")).toBe(`${HOME_ORIGIN}/custom/abc?wiki=ja#x`);
  });

  it("leaves home, staging and local development alone", () => {
    expect(movedTo("https://wikirace.win/daily")).toBeNull();
    expect(movedTo("https://wikirace-api-staging.ch3ohchun.workers.dev/")).toBeNull();
    expect(movedTo("http://localhost:5173/")).toBeNull();
  });
});
