import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { resources } from "@wikirace/i18n";
import { describe, expect, it } from "vitest";

/*
 * A regression guard the locale-parity suite can't give: the parity tests check
 * that every locale matches `en`, but nothing checks that the keys the WEB
 * references actually EXIST in `en`. A typo'd or removed key renders as its raw
 * string in all 13 languages with every other test still green — this fails instead.
 */

const en = resources.en.translation as unknown;
// Vitest runs with the web package as the working directory (directly, and under
// `pnpm -r test`), so its source tree is ./src from here.
const SRC = path.resolve(process.cwd(), "src");

function prodFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(...prodFiles(full));
      continue;
    }
    // Production source only: tests and the test setup use `t`/strings of their own.
    if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) && !full.includes(`${path.sep}test${path.sep}`)) {
      out.push(full);
    }
  }
  return out;
}

/** Resolve a dotted key path in `en`; `leaf` requires it to end on a string. */
function resolve(keyPath: string): unknown {
  let cur: unknown = en;
  for (const part of keyPath.split(".")) {
    if (typeof cur !== "object" || cur === null || !(part in cur)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}
const leaf = (keyPath: string): boolean => typeof resolve(keyPath) === "string";
const node = (keyPath: string): boolean => typeof resolve(keyPath) === "object" && resolve(keyPath) !== null;

const sources = prodFiles(SRC).map((f) => ({ rel: path.relative(SRC, f), text: readFileSync(f, "utf8") }));

describe("i18n: the web references only keys that exist in en", () => {
  it("every t('a.b.c') key resolves to an en string", () => {
    // t("key") / t('key') / t(`key`) / i18n.t("key"), not a ${…} template.
    const re = /\bt\(\s*[`'"]([a-zA-Z][a-zA-Z0-9_.]*)[`'"]\s*[),]/g;
    const missing: string[] = [];
    for (const { rel, text } of sources) {
      for (const m of text.matchAll(re)) {
        if (!leaf(m[1]!)) missing.push(`${m[1]} — ${rel}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("every play.raceError.* key a helper returns exists", () => {
    // These keys are built in helpers (e.g. startErrorKey) and handed to t() as a
    // variable, so the t() scan above wouldn't see them.
    const re = /[`'"](play\.raceError\.[a-zA-Z]+)[`'"]/g;
    const missing: string[] = [];
    for (const { rel, text } of sources) {
      for (const m of text.matchAll(re)) {
        if (!leaf(m[1]!)) missing.push(`${m[1]} — ${rel}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("the dynamic key families (modes.*, titles.*, guide.*) are present in en", () => {
    for (const prefix of ["modes", "titles", "guide.example", "guide.scene"]) {
      expect(node(prefix), prefix).toBe(true);
    }
  });
});
