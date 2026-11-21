import { describe, expect, it } from "vitest";
import { deviceLanguages, initialLocale, rememberLocale, storedLocale } from "./i18n";

/** An in-memory stand-in for localStorage. */
function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe("startup language", () => {
  it("follows the device language when nothing was picked", () => {
    expect(initialLocale(memoryStorage(), { languages: ["ja-JP", "en-US"] })).toBe("ja");
    expect(initialLocale(memoryStorage(), { languages: ["zh-Hant-TW"] })).toBe("zh-TW");
    expect(initialLocale(memoryStorage(), { languages: [], language: "ko-KR" })).toBe("ko");
    expect(initialLocale(memoryStorage(), { languages: ["nl-NL", "pt-BR"] })).toBe("pt");
  });

  it("falls back to English for an unsupported or unknown device language", () => {
    expect(initialLocale(memoryStorage(), { languages: ["nl-NL"] })).toBe("en");
    expect(initialLocale(null, {})).toBe("en"); // no storage, no device languages
  });

  it("lets a remembered menu choice win over the device language", () => {
    const storage = memoryStorage();
    rememberLocale("de", storage);
    expect(storedLocale(storage)).toBe("de");
    expect(initialLocale(storage, { languages: ["ja-JP"] })).toBe("de");
  });

  it("ignores a stored value that is not a supported locale", () => {
    expect(initialLocale(memoryStorage({ "wikirace:locale": "xx" }), { languages: ["fr-FR"] })).toBe("fr");
  });

  it("reads the device's whole preference list, else its single language", () => {
    expect(deviceLanguages({ languages: ["vi-VN", "en"], language: "vi-VN" })).toEqual(["vi-VN", "en"]);
    expect(deviceLanguages({ languages: [], language: "id-ID" })).toEqual(["id-ID"]);
    expect(deviceLanguages({})).toEqual([]);
  });
});
