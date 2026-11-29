import type { Env } from "./env";
import { isOwnerName } from "./owner";
import { statsKeyMatches } from "./owner-stats";
import { resolveSession } from "./session";

/*
 * Players have no accounts: the name they pick lives in their browser, and is
 * sent here so the rankings can show it next to their results. All the server
 * keeps is that one name on the player's anonymous (cookie) identity.
 */

/** Longest name, in characters (the name field allows the same). */
export const MAX_NAME_LENGTH = 24;

/**
 * Characters that can hide or reorder text on a public board. Every format
 * control (\p{Cf}) counts — soft hyphen, zero-width space, LRM/RLM, the bidi
 * embeddings/overrides/isolates, word joiner and invisible operators, the BOM,
 * the Mongolian vowel separator — plus a few blank-looking code points that
 * aren't \p{Cf}: the combining grapheme joiner and the Hangul fillers. ZWJ and
 * ZWNJ are kept: emoji sequences and several scripts need them.
 */
function isInvisible(char: string): boolean {
  const cp = char.codePointAt(0) ?? 0;
  if (cp === 0x200c || cp === 0x200d) return false; // ZWNJ / ZWJ
  if (/\p{Cf}/u.test(char)) return true;
  return cp === 0x034f || cp === 0x115f || cp === 0x1160 || cp === 0x3164 || cp === 0xffa0;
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

  // The owner's names are reserved: only a request proving ownership (the stats
  // key, as /api/session/name?key=…) may claim one, so a stranger can't name
  // their browser after the owner and be counted apart (and pollute) the private
  // stats. The owner names a device with the key once.
  if (isOwnerName(env, name) && !statsKeyMatches(env, new URL(request.url).searchParams.get("key") ?? "")) {
    return Response.json({ error: "reserved_name" }, { status: 403 });
  }

  if (name !== user.displayName) {
    await env.DB.prepare("UPDATE users SET display_name = ? WHERE id = ?").bind(name, user.id).run();
  }
  return Response.json({ name });
}
