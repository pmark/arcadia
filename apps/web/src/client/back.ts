/**
 * The app's own Back: a trail of the places the operator has seen in this
 * tab, so a phone with no browser back control can still go back. The trail
 * lives outside React, follows every hash change (links, sheets closing, the
 * browser's own back) and survives a reload through sessionStorage.
 *
 * One rule keeps it honest: arriving at the place just before the current one
 * is a step back, not a new step, so A → B → A leaves the trail at [A]. That
 * makes closing a sheet, the browser's back and this Back agree.
 */
import { useSyncExternalStore } from "react";
import { href, parse, type Place } from "./router.ts";

const KEY = "arcadia.trail";
const MAX = 50;
export const PORTFOLIO: Place = { name: "portfolio" };

/** A hash in one spelling (`#/p/x/map` and `#/p/x` are the same place). */
export const normal = (hash: string): string => href(parse(hash));

/** "Talk with Arcadia" opens the conversation over another page and hands over to it at once (components/Companion.tsx). */
const TALK = href({ name: "zen-talk" });

/** The trail after arriving at `hash`. Pure, for tests. */
export function arrive(been: readonly string[], hash: string): string[] {
  const at = normal(hash);
  // Talk is never a place to go back to: Back would only open it again.
  const trail = been.filter((place) => place !== TALK);
  const n = trail.length;
  if (n > 0 && trail[n - 1] === at) return [...trail];
  if (n > 1 && trail[n - 2] === at) return trail.slice(0, -1);
  return [...trail, at].slice(-MAX);
}

/**
 * Where Back goes from the end of `trail`: the place before, or, when there is
 * none, the Lab from an experiment's page (opened from a link) and the
 * Portfolio from everywhere else.
 */
export function backTarget(trail: readonly string[]): Place {
  if (trail.length > 1) return parse(trail[trail.length - 2]);
  const here = trail.length === 1 ? parse(trail[0]) : null;
  return here?.name === "lab" && here.experiment ? { name: "lab" } : PORTFOLIO;
}

/** A place in a few words, for "Back to …". `titleOf` turns a Project slug into its title. */
export function placeName(place: Place, titleOf: (slug: string) => string | undefined = () => undefined): string {
  switch (place.name) {
    case "portfolio":
      return "Portfolio";
    case "display":
      return "the room display";
    case "board":
      return place.step ? `Focus step ${place.step}` : place.home === "start" ? "Start something" : place.home === "zen" ? "Calm view" : place.home === "full" || place.focus ? "Focus" : "Home";
    case "new":
      return "New project";
    case "remote":
      return "Remote";
    case "pair":
      return "Pair";
    case "learned":
      return "Learned";
    case "plugins":
      return "Plugins";
    case "lab":
      return place.experiment ? `Lab experiment ${place.experiment}` : "Lab";
    case "health":
      return "Health & Status";
    case "velocity":
      return "Velocity";
    case "releases":
      return "Releases";
    case "scheduled":
      return "Scheduled work";
    case "voice-menu":
      return "Voice menu";
    case "everything":
      return "Everything";
    case "activity":
      return "Activity";
    case "sessions":
      return "Sessions";
    case "vision":
      return place.project ? `${titleOf(place.project) ?? place.project} Vision` : "Portfolio Vision";
    case "zen-talk":
      return "Talk with Arcadia";
    case "next":
      return "Next step";
    case "todo":
      return "To-do list";
    case "ask":
      return "the request";
    case "diary":
      return "Operator diary";
    case "brief":
      return "Brief";
    case "settings":
      return "Settings";
    case "project": {
      const title = titleOf(place.slug) ?? place.slug;
      if (place.sheet) return `${title} ${place.sheet.kind}${place.sheet.session ? " session" : ""}`;
      return place.tab === "map" ? title : `${title} ${place.tab}`;
    }
  }
}

/** Whether a place shows Back: every place except the Portfolio. */
export const showsBack = (place: Place): boolean => place.name !== "portfolio";

/**
 * Text typed into a field that would be lost by leaving: any non-empty text
 * field or text area under `root`, except searches and fields that keep their
 * own draft (marked `data-keeps-draft`).
 */
export function unsavedText(root: ParentNode | null): boolean {
  if (!root) return false;
  const fields = root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("textarea, input");
  for (const f of fields) {
    if (f.closest("[data-keeps-draft]")) continue;
    if (f.tagName === "INPUT") {
      const type = ((f as HTMLInputElement).type || "text").toLowerCase();
      if (!["text", "url", "email", "tel", "number"].includes(type)) continue;
    }
    if (f.value.trim() !== "") return true;
  }
  return false;
}

// ---- The live trail -------------------------------------------------------

let trail: string[] = [];
const subs = new Set<() => void>();

function save() {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(trail));
  } catch {
    /* storage off: the trail lasts this page */
  }
}

function load(): string[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((s): s is string => typeof s === "string").slice(-MAX) : [];
  } catch {
    return [];
  }
}

function onHash() {
  trail = arrive(trail, window.location.hash);
  save();
  subs.forEach((f) => f());
}

if (typeof window !== "undefined") {
  trail = arrive(load(), window.location.hash);
  save();
  window.addEventListener("hashchange", onHash);
}

/** The live trail (tests and the button read it). */
export function useTrail(): readonly string[] {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => trail,
    () => trail
  );
}

/**
 * Go back: to the place before, or the Portfolio. If the view holds typed
 * text with no draft of its own, ask first, so Back never loses it silently.
 */
export function goBack(target: Place, root: ParentNode | null = typeof document !== "undefined" ? document.querySelector("main") : null): boolean {
  if (unsavedText(root) && !window.confirm("Leave this view? The text you typed here will be lost.")) return false;
  window.location.hash = href(target).slice(1);
  return true;
}

/** Off a step that was just finished or put off: back to the next step screen when it was opened from there, so a sitting goes on; home otherwise. */
export function leaveStep(): void {
  const from = backTarget(trail);
  window.location.hash = href(from.name === "next" ? from : { name: "board", step: null }).slice(1);
}
