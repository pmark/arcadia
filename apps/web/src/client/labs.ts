/**
 * The voice preview's switch (docs/design/UX-VISION.md §9, stages 1 to 4).
 * Off by default. `?voice=1` turns it on for this browser and remembers it;
 * `?voice=0` turns it off again. With it off, none of the voice, switcher,
 * activity or remote code runs and the app is exactly as before.
 */
const KEY = "arcadia.voice";

export function voiceLabsOn(): boolean {
  try {
    const flag = new URLSearchParams(window.location.search).get("voice");
    if (flag === "1") localStorage.setItem(KEY, "1");
    if (flag === "0") localStorage.removeItem(KEY);
    return localStorage.getItem(KEY) === "1";
  } catch {
    return new URLSearchParams(window.location.search).get("voice") === "1";
  }
}

/** A stable id for this browser tab, so the shared session can tell devices apart. */
export function deviceId(): string {
  try {
    const have = sessionStorage.getItem("arcadia.device");
    if (have) return have;
    const id = `d-${Math.random().toString(36).slice(2, 10)}`;
    sessionStorage.setItem("arcadia.device", id);
    return id;
  } catch {
    return `d-${Math.random().toString(36).slice(2, 10)}`;
  }
}

/** Reads and remembers a boolean preference. */
export function pref(name: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(`arcadia.${name}`);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}

export function setPref(name: string, value: boolean): void {
  try {
    localStorage.setItem(`arcadia.${name}`, value ? "1" : "0");
  } catch {
    /* storage off: the choice lasts this page */
  }
}

/** The phone breakpoint, the same one app.css uses. */
export const PHONE_QUERY = "(max-width: 700px)";

/**
 * Beta 1's scope (decided 2026-12-12): pilot testers see the Focus Board, a
 * room per project with its coordinator, tasks to merged PRs, pings and New
 * project. Proposals were left out then; since 2026-12-12 (pmark chose Iris's
 * plans-and-designs design) ideas are back in every room's Plans view, so
 * nothing reads FULL_SCOPE now. `?full=1` is kept for the next lab switch.
 */
const FULL_KEY = "arcadia.full";

export function fullScopeOn(): boolean {
  try {
    const flag = new URLSearchParams(window.location.search).get("full");
    if (flag === "1") localStorage.setItem(FULL_KEY, "1");
    if (flag === "0") localStorage.removeItem(FULL_KEY);
    return localStorage.getItem(FULL_KEY) === "1";
  } catch {
    return new URLSearchParams(window.location.search).get("full") === "1";
  }
}

/**
 * Zen Mode (docs: Iris's Zen Mode design, PR 2): a calm layer over the same
 * data for an operator who never wants to see the machinery. Off by default.
 * `?zen=1` turns it on for this browser and remembers it; `?zen=0` turns it off.
 */
const ZEN_KEY = "arcadia.zen";

export function zenOn(): boolean {
  try {
    const flag = new URLSearchParams(window.location.search).get("zen");
    if (flag === "1") localStorage.setItem(ZEN_KEY, "1");
    if (flag === "0") localStorage.removeItem(ZEN_KEY);
    return localStorage.getItem(ZEN_KEY) === "1";
  } catch {
    return new URLSearchParams(window.location.search).get("zen") === "1";
  }
}

/** Read once per page load. */
export const ZEN: boolean = typeof window !== "undefined" && zenOn();

/** Read once per page load: the scope doesn't change while the app runs. Zen implies beta scope, so ?full=1 waits while Zen is on. */
export const FULL_SCOPE: boolean = typeof window !== "undefined" && !ZEN && fullScopeOn();

/** Ideas (proposals) show everywhere but in Zen Mode, which keeps to the work at hand. Read once per page load. */
export const IDEAS: boolean = !ZEN;

/**
 * Velocity (docs/design/velocity/README.md): off by default. `?velocity=1`
 * shows the Project's Velocity tab and the portfolio home's Velocity row for
 * this browser and remembers it; `?velocity=0` hides them again. The places
 * themselves (#/velocity, #/p/<slug>/velocity) open from a link either way.
 */
export function velocityOn(): boolean {
  try {
    const flag = new URLSearchParams(window.location.search).get("velocity");
    if (flag === "1") localStorage.setItem("arcadia.velocity", "1");
    if (flag === "0") localStorage.removeItem("arcadia.velocity");
    return localStorage.getItem("arcadia.velocity") === "1";
  } catch {
    return new URLSearchParams(window.location.search).get("velocity") === "1";
  }
}

/** Read once per page load. */
export const VELOCITY: boolean = typeof window !== "undefined" && velocityOn();
