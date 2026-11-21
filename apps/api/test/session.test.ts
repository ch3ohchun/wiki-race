import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

interface SessionResponse {
  user: { id: string; displayName: string; isGuest: boolean };
}

const URL = "https://wikirace.test/api/session";

function tokenFromSetCookie(setCookie: string): string {
  return setCookie.split(";")[0]!.split("=")[1]!;
}

describe("GET /api/session (anonymous session)", () => {
  it("creates a new guest when no cookie is present", async () => {
    const res = await SELF.fetch(URL);
    expect(res.status).toBe(200);

    const body = (await res.json()) as SessionResponse;
    expect(body.user.isGuest).toBe(true);
    expect(body.user.id).toMatch(/^[0-9a-f-]{36}$/);

    const setCookie = res.headers.get("Set-Cookie") ?? "";
    expect(setCookie).toContain(`${"wr_session"}=`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("SameSite=Lax");
  });

  it("returns 401 for a forged/unknown token (not treated as a new guest)", async () => {
    const res = await SELF.fetch(URL, {
      headers: { Cookie: "wr_session=forged0000000000000000000000000000" },
    });
    expect(res.status).toBe(401);
    // ...but the dead cookie is cleared, so the client's retry gets a fresh guest
    // instead of being stuck on 401 forever.
    const clear = res.headers.get("Set-Cookie") ?? "";
    expect(clear).toContain("wr_session=;");
    expect(clear).toContain("Max-Age=0");
  });

  it("resolves the same user for a valid session cookie", async () => {
    const first = await SELF.fetch(URL);
    const firstUser = ((await first.json()) as SessionResponse).user;
    const token = tokenFromSetCookie(first.headers.get("Set-Cookie") ?? "");

    const second = await SELF.fetch(URL, { headers: { Cookie: `wr_session=${token}` } });
    expect(second.status).toBe(200);
    const secondUser = ((await second.json()) as SessionResponse).user;

    expect(secondUser.id).toBe(firstUser.id);
    // A valid request does not re-issue a cookie.
    expect(second.headers.get("Set-Cookie")).toBeNull();
  });
});
