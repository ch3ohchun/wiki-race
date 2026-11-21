import { describe, expect, it } from "vitest";
import {
  START_POOL,
  dateSeededPair,
  hashString,
  pickTwoDistinct,
  poolFor,
} from "../src/content";

describe("content pool", () => {
  it("has non-trivial pools for en and zh-tw and falls back to en", () => {
    expect(START_POOL.en!.length).toBeGreaterThanOrEqual(10);
    expect(START_POOL["zh"]!.length).toBeGreaterThanOrEqual(10);
    expect(poolFor("EN")).toBe(START_POOL.en);
    expect(poolFor("zh-TW")).toBe(START_POOL["zh"]); // zh variant → zh pool
    expect(poolFor("zh")).toBe(START_POOL["zh"]);
    expect(poolFor("fr")).toBe(START_POOL.en); // unknown → en fallback
  });

  it("pickTwoDistinct never returns the same index, across the whole range", () => {
    const pool = ["a", "b", "c", "d", "e"];
    for (let i = 0; i < pool.length; i += 1) {
      for (let j = 0; j < pool.length; j += 1) {
        const seq = [i / pool.length, j / (pool.length - 1)];
        let k = 0;
        const [start, target] = pickTwoDistinct(pool, () => seq[k++ % seq.length]!);
        expect(start).not.toBe(target);
        expect(pool).toContain(start);
        expect(pool).toContain(target);
      }
    }
  });

  it("dateSeededPair is deterministic per date and distinct", () => {
    const pool = START_POOL.en!;
    const a = dateSeededPair(pool, "2026-11-21");
    const b = dateSeededPair(pool, "2026-11-21");
    const c = dateSeededPair(pool, "2026-11-22");
    expect(a).toEqual(b); // stable for the same date
    expect(a[0]).not.toBe(a[1]); // distinct start/target
    expect(a).not.toEqual(c); // different date → (very likely) different pair
  });

  it("hashString is stable and unsigned", () => {
    expect(hashString("x")).toBe(hashString("x"));
    expect(hashString("2026-11-21")).toBeGreaterThanOrEqual(0);
  });
});
