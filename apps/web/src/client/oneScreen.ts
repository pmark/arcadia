/**
 * What an ordinary visit opens on this device: the rover world
 * (views/World.tsx), unless the operator chose otherwise. `?world=0`, or Zen
 * in Settings, goes back to Zen and is remembered on this browser; `?world=1`,
 * or Rovers in Settings, returns.
 *
 * With the rover world off, `?one=1` puts the one calm screen in place of Zen,
 * and `?one=0` takes it away again. The rover world opens that same screen
 * from inside it.
 */
const KEYS = { one: "arcadia.one", world: "arcadia.world" };
let roversFirst = false;

/** Said once by the app's own entry (main.tsx). A part of the app drawn by itself keeps Zen, so it needs no 3D. */
export function openOnRovers(): void {
  roversFirst = true;
}

export function adoptOneScreenLink(search: string): void {
  const params = new URLSearchParams(search);
  for (const [name, key] of Object.entries(KEYS)) {
    const flag = params.get(name);
    if (flag === "1" || flag === "0") keep(key, flag);
  }
}

export const saveWorld = (on: boolean): void => keep(KEYS.world, on ? "1" : "0");

/** The choice also holds while this page is open where storage is off. */
const chosen = new Map<string, string>();
function keep(key: string, flag: string): void {
  chosen.set(key, flag);
  try {
    localStorage.setItem(key, flag);
    chosen.delete(key);
  } catch {
    // Storage off: kept above instead.
  }
}

function read(key: string): string | null {
  if (chosen.has(key)) return chosen.get(key)!;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export const oneScreenOn = (): boolean => read(KEYS.one) === "1";
export const worldOn = (): boolean => (read(KEYS.world) ?? (roversFirst ? "1" : "0")) === "1";
