import type { Env } from "./env";
import { resolveSession } from "./session";

/*
 * Players have no accounts: the name they pick lives in their browser, and is
 * sent here so the rankings can show it next to their results. All the server
 * keeps is that one name on the player's anonymous (cookie) identity.
 */

/** Longest name, in characters (the name field allows the same). */
export const MAX_NAME_LENGTH = 24;

/**
 * Characters that can hide or reorder text on a public board: zero-width
 * space, LRM/RLM, bidi embeddings and overrides (U+202A–202E), word joiner and
 * invisible operators (U+2060–2064), bidi isolates (U+2066–2069) and the BOM.
 * ZWJ and ZWNJ stay: emoji sequences and several scripts need them.
 */
function isInvisible(char: string): boolean {
  const cp = char.codePointAt(0) ?? 0;
  return (
    cp === 0x200b ||
    cp === 0x200e ||
    cp === 0x200f ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x2064) ||
    (cp >= 0x2066 && cp <= 0x2069) ||
    cp === 0xfeff
  );
}

/** A name fit to show on a public ranking, or null if nothing usable is left. */
export function cleanDisplayName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = Array.from(raw.normalize("NFKC"))
    .filter((char) => !isInvisible(char))
    .join("")
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ")
    .trim();
  const cut = Array.from(name).slice(0, MAX_NAME_LENGTH).join("").trim();
  return cut === "" ? null : cut;
}

/** POST /api/session/name {"name"} — show this name for the player's results. */
export async function handleSetName(request: Request, env: Env): Promise<Response> {
  const user = await resolveSession(env, request, Date.now());
  if (user === null) return Response.json({ error: "unauthenticated" }, { status: 401 });

  const text = await request.text();
  if (text.length > 1024) return Response.json({ error: "invalid_name" }, { status: 400 });
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // fall through: not JSON
  }
  const name = cleanDisplayName((body as { name?: unknown } | null)?.name);
  if (name === null) return Response.json({ error: "invalid_name" }, { status: 400 });

  if (name !== user.displayName) {
    await env.DB.prepare("UPDATE users SET display_name = ? WHERE id = ?").bind(name, user.id).run();
  }
  return Response.json({ name });
}
