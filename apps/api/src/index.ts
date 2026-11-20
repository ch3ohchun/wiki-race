import { handleArticle } from "./article-proxy";
import type { Env } from "./env";
import { createGuestSession, parseCookies, resolveSession, SESSION_COOKIE } from "./session";

export { RoomDO } from "./room-do";

const ROOM_CONNECT =
  /^\/rooms\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/connect$/i;
const ARTICLE = /^\/api\/article\/([a-z-]{2,20})\/(\d+)$/i;

/**
 * GET /api/session — "ensure a session". No cookie → create a new guest
 * (200 + Set-Cookie). Cookie present but invalid/expired → 401. Valid → the user.
 */
async function handleSession(request: Request, env: Env): Promise<Response> {
  const now = Date.now();
  const token = parseCookies(request.headers.get("Cookie"))[SESSION_COOKIE];

  if (token === undefined || token === "") {
    const guest = await createGuestSession(env, now);
    return Response.json({ user: guest.user }, { headers: { "Set-Cookie": guest.setCookie } });
  }

  const user = await resolveSession(env, request, now);
  if (user === null) {
    return Response.json({ error: "invalid_session" }, { status: 401 });
  }
  return Response.json({ user });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return Response.json({ ok: true });
    }

    if (request.method === "GET" && url.pathname === "/api/session") {
      return handleSession(request, env);
    }

    const articleMatch = ARTICLE.exec(url.pathname);
    if (request.method === "GET" && articleMatch) {
      return handleArticle(env, articleMatch[1]!.toLowerCase(), Number(articleMatch[2]), (u) =>
        fetch(u),
      );
    }

    const roomMatch = ROOM_CONNECT.exec(url.pathname);
    if (roomMatch) {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return new Response("Expected WebSocket upgrade", { status: 426 });
      }
      const roomId = roomMatch[1]!;
      const stub = env.ROOM.get(env.ROOM.idFromName(roomId));
      return stub.fetch(new Request(`https://room/${roomId}/connect`, request));
    }

    return new Response("Not Found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
