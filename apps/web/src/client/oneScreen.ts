/**
 * The one calm screen's switch. Off by default: without it Operator opens on
 * Zen exactly as before and none of the screen's code draws. `?one=1` turns it
 * on for this browser and remembers it; `?one=0` turns it off again.
 *
 * `?world=1` and `?world=0` do the same for the rover world (views/World.tsx),
 * which opens first and opens the one calm screen from inside it.
 */
const KEYS = { one: "arcadia.one", world: "arcadia.world" };

export function adoptOneScreenLink(search: string): void {
  const params = new URLSearchParams(search);
  try {
    for (const [name, key] of Object.entries(KEYS)) {
      if (params.get(name) === "1") localStorage.setItem(key, "1");
      if (params.get(name) === "0") localStorage.removeItem(key);
    }
  } catch {
    // Storage off: both stay off.
  }
}

function on(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export const oneScreenOn = (): boolean => on(KEYS.one);
export const worldOn = (): boolean => on(KEYS.world);
