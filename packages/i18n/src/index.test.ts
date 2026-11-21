import { describe, expect, it } from "vitest";
import {
  LOCALE_NAMES,
  SUPPORTED_LOCALES,
  WIKI_LANGUAGE_FOR_LOCALE,
  detectLocale,
  matchLocale,
  resources,
} from "./index";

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

/** key → value for every leaf string. */
function flatEntries(obj: Record<string, unknown>, prefix = ""): Array<[string, string]> {
  return Object.entries(obj).flatMap(([key, value]) =>
    typeof value === "object" && value !== null
      ? flatEntries(value as Record<string, unknown>, `${prefix}${key}.`)
      : [[`${prefix}${key}`, String(value)] as [string, string]],
  );
}

/** The placeholders a string carries: i18next's {{x}} and the share card's {x}. */
function placeholders(value: string): string[] {
  return [...value.matchAll(/\{\{\w+\}\}|\{\w+\}/g)].map((m) => m[0]).sort();
}

describe("languages", () => {
  it("has at least ten, each with a menu name and a Wikipedia edition", () => {
    expect(SUPPORTED_LOCALES.length).toBeGreaterThanOrEqual(10);
    for (const locale of SUPPORTED_LOCALES) {
      expect(LOCALE_NAMES[locale].trim()).not.toBe("");
      expect(WIKI_LANGUAGE_FOR_LOCALE[locale]).toMatch(/^[a-z]{2,3}(-[a-z]{2})?$/);
    }
  });

  it("keeps every placeholder of the English text in every translation", () => {
    const base = new Map(flatEntries(resources.en.translation));
    for (const locale of SUPPORTED_LOCALES) {
      for (const [key, value] of flatEntries(resources[locale].translation)) {
        expect(placeholders(value), `${locale} ${key}`).toEqual(placeholders(base.get(key) ?? ""));
      }
    }
  });

  it("matches a device language tag to a supported locale", () => {
    expect(matchLocale("ja-JP")).toBe("ja");
    expect(matchLocale("pt-BR")).toBe("pt");
    expect(matchLocale("de")).toBe("de");
    expect(matchLocale("EN_us")).toBe("en");
    expect(matchLocale("in-ID")).toBe("id"); // legacy Indonesian code
    expect(matchLocale("zh-Hant-TW")).toBe("zh-TW");
    expect(matchLocale("zh-HK")).toBe("zh-TW");
    expect(matchLocale("zh-TW")).toBe("zh-TW");
    expect(matchLocale("zh-Hans-CN")).toBe("zh-CN");
    expect(matchLocale("zh-SG")).toBe("zh-CN");
    expect(matchLocale("zh")).toBe("zh-CN");
    expect(matchLocale("nl-NL")).toBeNull();
    expect(matchLocale("")).toBeNull();
  });

  it("detects the first supported device language, else English", () => {
    expect(detectLocale(["nl-NL", "ko-KR", "en-US"])).toBe("ko");
    expect(detectLocale(["zh-Hant-TW", "en"])).toBe("zh-TW");
    expect(detectLocale(["nl-NL", "sv-SE"])).toBe("en");
    expect(detectLocale([])).toBe("en");
  });
});
