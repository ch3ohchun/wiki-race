import { describe, expect, it, vi } from "vitest";
import { withRetry } from "./retry";

describe("withRetry", () => {
  it("returns the first success without retrying", async () => {
    const fn = vi.fn(async () => 7);
    expect(await withRetry(fn, 3, 0)).toBe(7);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("retries failures and returns a later success", async () => {
    let n = 0;
    const fn = vi.fn(async () => {
      n += 1;
      if (n < 3) throw new Error("flaky");
      return "ok";
    });
    expect(await withRetry(fn, 3, 0)).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("throws the last error once attempts are exhausted", async () => {
    const fn = vi.fn(async () => {
      throw new Error("down");
    });
    await expect(withRetry(fn, 2, 0)).rejects.toThrow("down");
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
