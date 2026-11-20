import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import i18n from "../i18n";

// With `globals: false`, Testing Library's automatic cleanup (which hooks a
// global afterEach) does not register, so unmount explicitly between tests.
afterEach(() => {
  cleanup();
  void i18n.changeLanguage("en"); // reset UI locale between tests
});
