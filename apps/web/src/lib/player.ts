/*
 * The player's own record, kept only in this browser — there are no accounts:
 * the name they chose and their best result in each mode, in one small entry
 * (`{"v":1,"name":"…","best":{"daily":[3,41000]}}`). The name also goes to the
 * server, but only to be shown beside their results on the rankings.
 */

const KEY = "wikirace:me";
/** This device's owner key, remembered from a ?ownerkey=… link (see captureOwnerKey). */
const OWNER_KEY = "wikirace:ownerKey";
/** Where earlier versions kept the same things, one key each (folded in once). */
const LEGACY_NAME = "wikirace:name";
const LEGACY_BEST = "wikirace:best:";

export const DEFAULT_NAME = "Anonymous";

export interface BestRecord {
  steps: number;
  elapsedMs: number;
}

interface Me {
  v: 1;
  name?: string;
  /** mode → [steps, elapsed ms] */
  best: Record<string, [number, number]>;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null; // storage disabled (e.g. some private modes)
  }
}

function isPair(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && value.every((n) => Number.isFinite(n));
}

function write(store: Storage, me: Me): boolean {
  try {
    store.setItem(KEY, JSON.stringify(me));
    return true;
  } catch {
    return false; // full or disabled: this visit still works, it just isn't remembered
  }
}

/** Fold the old one-key-per-thing storage into the record, once. */
function migrate(store: Storage): Me {
  const me: Me = { v: 1, best: {} };
  const name = store.getItem(LEGACY_NAME);
  if (name !== null && name.trim() !== "" && name !== DEFAULT_NAME) me.name = name.trim();
  const legacy = [LEGACY_NAME];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (key === null || !key.startsWith(LEGACY_BEST)) continue;
    legacy.push(key);
    try {
      const best = JSON.parse(store.getItem(key) ?? "") as Partial<BestRecord>;
      const pair = [best.steps, best.elapsedMs];
      if (isPair(pair)) me.best[key.slice(LEGACY_BEST.length)] = pair;
    } catch {
      // unreadable: dropped
    }
  }
  const hadAny = legacy.some((key) => store.getItem(key) !== null);
  if (hadAny && write(store, me)) for (const key of legacy) store.removeItem(key);
  return me;
}

function read(): Me {
  const store = storage();
  if (store === null) return { v: 1, best: {} };
  try {
    const raw = store.getItem(KEY);
    if (raw === null) return migrate(store);
    const parsed = JSON.parse(raw) as Partial<Me>;
    const best: Me["best"] = {};
    for (const [mode, pair] of Object.entries(parsed.best ?? {})) if (isPair(pair)) best[mode] = pair;
    return { v: 1, ...(typeof parsed.name === "string" && parsed.name !== "" ? { name: parsed.name } : {}), best };
  } catch {
    return { v: 1, best: {} };
  }
}

function update(change: (me: Me) => void): void {
  const store = storage();
  if (store === null) return;
  const me = read();
  change(me);
  write(store, me);
}

export function getPlayerName(): string {
  return read().name ?? DEFAULT_NAME;
}

/** The name the player chose, or null if they never set one (the share card then shows no name). */
export function getChosenName(): string | null {
  const name = read().name;
  return name === undefined || name === DEFAULT_NAME ? null : name;
}

/** This device's owner key, if it was marked as the owner's, else null. */
export function getOwnerKey(): string | null {
  try {
    const key = storage()?.getItem(OWNER_KEY) ?? null;
    return key !== null && key !== "" ? key : null;
  } catch {
    return null;
  }
}

/**
 * Mark this browser as the owner's by remembering the stats key from a
 * `?ownerkey=…` link (opened once per device, handy on a phone where the console
 * isn't). The key then rides along when the chosen name is saved, so the owner —
 * and only the owner — may take a reserved owner name. Returns whether it found one.
 */
export function captureOwnerKey(search: string): boolean {
  let key: string | null = null;
  try {
    key = new URLSearchParams(search).get("ownerkey");
  } catch {
    return false;
  }
  if (key === null || key.trim() === "") return false;
  try {
    storage()?.setItem(OWNER_KEY, key.trim());
  } catch {
    // storage disabled: the key just isn't remembered
  }
  return true;
}

export function setPlayerName(name: string): void {
  const trimmed = name.trim();
  update((me) => {
    if (trimmed === "" || trimmed === DEFAULT_NAME) delete me.name;
    else me.name = trimmed;
  });
}

/** The player's personal best for a mode (fewest steps, then fastest). */
export function getBest(mode: string): BestRecord | null {
  const pair = read().best[mode];
  return pair === undefined ? null : { steps: pair[0], elapsedMs: pair[1] };
}

/** Record a finish; returns the (possibly updated) best and whether it's new. */
export function updateBest(
  mode: string,
  steps: number,
  elapsedMs: number,
): { best: BestRecord; isNewBest: boolean } {
  const prev = getBest(mode);
  const isNewBest =
    prev === null || steps < prev.steps || (steps === prev.steps && elapsedMs < prev.elapsedMs);
  const best = isNewBest ? { steps, elapsedMs } : prev;
  if (isNewBest) {
    update((me) => {
      me.best[mode] = [steps, elapsedMs];
    });
  }
  return { best, isNewBest };
}
