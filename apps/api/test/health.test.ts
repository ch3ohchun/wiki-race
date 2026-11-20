import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("GET /health", () => {
  it("returns { ok: true }", async () => {
    const res = await SELF.fetch("https://wikirace.test/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ ok: true });
  });

  it("returns 404 for unknown routes", async () => {
    const res = await SELF.fetch("https://wikirace.test/nope");
    expect(res.status).toBe(404);
  });
});
