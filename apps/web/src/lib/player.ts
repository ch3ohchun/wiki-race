/** The player's chosen display name, persisted in localStorage (default Anonymous). */

const KEY = "wikirace:name";
export const DEFAULT_NAME = "Anonymous";

export function getPlayerName(): string {
  try {
    const name = localStorage.getItem(KEY);
    return name !== null && name.trim() !== "" ? name : DEFAULT_NAME;
  } catch {
    return DEFAULT_NAME;
  }
}

export function setPlayerName(name: string): void {
  try {
    localStorage.setItem(KEY, name.trim() === "" ? DEFAULT_NAME : name.trim());
  } catch {
    // ignore (private mode / storage disabled)
  }
}
