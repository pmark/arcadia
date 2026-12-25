/**
 * The one calm screen's switch. Off by default: without it Operator opens on
 * Zen exactly as before and none of the screen's code draws. `?one=1` turns it
 * on for this browser and remembers it; `?one=0` turns it off again.
 */
const KEY = "arcadia.one";

export function adoptOneScreenLink(search: string): void {
  const flag = new URLSearchParams(search).get("one");
  try {
    if (flag === "1") localStorage.setItem(KEY, "1");
    if (flag === "0") localStorage.removeItem(KEY);
  } catch {
    // Storage off: the screen stays off.
  }
}

export function oneScreenOn(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}
