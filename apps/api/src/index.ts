import type { Env } from "./env";

export { RoomDO } from "./room-do";

const ROOM_CONNECT =
  /^\/rooms\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/connect$/i;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return Response.json({ ok: true });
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
