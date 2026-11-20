import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES, resources } from "./index";

function flatKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([key, value]) =>
    typeof value === "object" && value !== null
      ? flatKeys(value as Record<string, unknown>, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  );
}

function flatValues(obj: Record<string, unknown>): string[] {
  return Object.values(obj).flatMap((value) =>
    typeof value === "object" && value !== null
      ? flatValues(value as Record<string, unknown>)
      : [String(value)],
  );
}

describe("i18n resources", () => {
  it("covers exactly the supported locales", () => {
    expect(Object.keys(resources).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  });

  it("every locale has the exact same key set (no missing translations)", () => {
    const base = flatKeys(resources.en.translation).sort();
    expect(base.length).toBeGreaterThan(0);
    for (const locale of SUPPORTED_LOCALES) {
      expect(flatKeys(resources[locale].translation).sort()).toEqual(base);
    }
  });

  it("has no empty translation values", () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const value of flatValues(resources[locale].translation)) {
        expect(value.trim().length).toBeGreaterThan(0);
      }
    }
  });
});
