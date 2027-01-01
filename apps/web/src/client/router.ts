/**
 * Places (DESIGN.md §6.2) as hash routes, so the app works from a file, the
 * host or a Capacitor shell with no server routing.
 *   #/                         saved home view, Zen by default
 *   #/zen                      Zen for this visit
 *   #/zen/start                Zen planning draft
 *   #/todo                     the operator's to-do list: what can wait first, then today (views/Todo.tsx)
 *   #/ask/:id                  one request by itself, to answer (views/Ask.tsx)
 *   #/zen/next                 the next best step, and what can leave the list first (views/NextStep.tsx)
 *   #/focus                    Full view (Focus Board) for this visit
 *   #/board/:code              a board step opened over the board
 *   #/focus/:code              a board step on the Focus Board's stage
 *   #/focus/card/:id           a decision card on the Focus Board's stage
 *   #/projects                 portfolio
 *   #/display                  the room display: the whole portfolio legible across a room (views/Ambient.tsx)
 *   #/new                      New project: pick a folder, name it, theme it, make it
 *   #/p/:slug                  Project (conversation + map)
 *   #/p/:slug/:tab             map | docs | crew | learned | history (the whole conversation) | velocity | settings
 *   #/p/:slug/settings/:row[/:field]  one Settings row open (design/settingsRows.ts), optionally one field
 *   #/p/:slug/experiments[/:name]     the project's Experiments (once turned on in its Settings), or one experiment's page
 *   #/settings[/:row[/:field]] the portfolio's Settings, shared by every project (design/settingsRows.ts)
 *   #/velocity                 the portfolio's velocity, and each Project's
 *   #/releases                 releases that reached customers by week and product, and finished work still waiting
 *   #/everything               one list: what needs the operator, what is moving, what finished lately (views/Everything.tsx)
 *   #/activity                 who is working on what now, and what moved in the last day, across Projects
 *   #/sessions[/list|/map]    every agent session: an overview, a list, a map
 *   #/sessions/list/:id       the list, with that session open
 *   #/brief                    the morning brief: what needs the operator, and what happened overnight
 *   #/learned                  what Arcadia has learned, across the portfolio
 *   #/plugins                  what plugins add to this Arcadia: on, off, add one, start work from one
 *   #/lab                      the Lab: quick experiments, each a page to try at once
 *   #/lab/:name                one experiment's own page: open it, share it, its tasks and pull requests
 *   #/p/:slug/task/:id         task sheet over the Project
 *   #/p/:slug/task/:id/session the task's worker session, the sheet's second face
 *   #/p/:slug/plan/:id         plan sheet
 *   #/p/:slug/proposal/:id     proposal sheet
 *   #/p/:slug/doc/:path        doc sheet (path URI-encoded)
 *   #/p/:slug/thread/:key      a thread opened over the room (key URI-encoded: task%3Aid)
 *   #/p/:slug/card/:id         a card's sheet: the thread it was asked in, the card open at its head
 *   #/remote                   the phone's remote for the big screen (voice preview)
 *   #/pair                     pair a phone and a big screen: a code on a desk, the code's entry on a phone
 *   #/pair/:code               the phone's entry with a four-digit code filled in (the link a code opens)
 */
import { useEffect, useState } from "react";

/** A Vision selection lives in the route, including the stop opened from a synthesis citation. */
export type VisionPlace = { name: "vision"; project?: string; landmark?: string; intention?: string; suggestion?: string };

export type Tab = "map" | "docs" | "crew" | "learned" | "library" | "history" | "velocity" | "settings" | "site" | "experiments";
export type Sheet = { kind: "task" | "plan" | "proposal" | "doc"; id: string; session?: boolean } | ThreadSheet | null;
/** A sheet the room draws itself (views/ThreadView.tsx), not the record sheet: a thread, or a card's thread. */
export type ThreadSheet = { kind: "thread" | "card"; id: string; session?: undefined };
export const isThreadSheet = (sheet: Sheet | undefined): sheet is ThreadSheet => sheet?.kind === "thread" || sheet?.kind === "card";
/** What the Focus Board's stage holds when the operator chose it; null means the board's own pick. */
export type BoardFocus = { kind: "step" | "card"; id: string };
/** The Sessions screen's three views. */
export type SessionsTab = "overview" | "list" | "map";
export type Place = VisionPlace | { name: "board"; step: string | null; focus?: BoardFocus | null; home?: "zen" | "full" | "start" } | { name: "portfolio" } | { name: "display" } | { name: "new" } | { name: "remote" } | { name: "pair"; code: string | null } | { name: "learned" } | { name: "plugins" } | { name: "lab"; experiment?: string | null } | { name: "health" } | { name: "velocity" } | { name: "releases" } | { name: "scheduled" } | { name: "voice-menu" } | { name: "everything" } | { name: "activity" } | { name: "sessions"; tab: SessionsTab; /** The session the list starts with open. */ open?: string } | { name: "brief" } | { name: "diary" } | { name: "zen-talk" } | { name: "next" } | { name: "todo" } | { name: "ask"; card: string } | { name: "settings"; row: string | null; field: string | null } | { name: "project"; slug: string; tab: Tab; sheet: Sheet; row?: string | null; field?: string | null; experiment?: string | null };

export function parse(hash: string): Place {
  let parts: string[];
  try {
    parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return { name: "board", step: null };
  }
  if (parts[0] === "remote" && parts.length === 1) return { name: "remote" };
  if (parts[0] === "pair" && parts.length === 1) return { name: "pair", code: null };
  if (parts[0] === "pair" && parts.length === 2 && /^\d{4}$/.test(parts[1])) return { name: "pair", code: parts[1] };
  if (parts[0] === "learned" && parts.length === 1) return { name: "learned" };
  if (parts[0] === "plugins" && parts.length === 1) return { name: "plugins" };
  if (parts[0] === "lab" && parts.length === 1) return { name: "lab" };
  // An experiment's own page; the view says plainly when the Lab has no such experiment.
  if (parts[0] === "lab" && parts.length === 2) return { name: "lab", experiment: parts[1] };
  if (parts[0] === "health" && parts.length === 1) return { name: "health" };
  if (parts[0] === "velocity" && parts.length === 1) return { name: "velocity" };
  if (parts[0] === "releases" && parts.length === 1) return { name: "releases" };
  if (parts[0] === "scheduled" && parts.length === 1) return { name: "scheduled" };
  // The voice menu, a Lab experiment built into the app (docs/design/voice-menu/README.md).
  if (parts[0] === "voice-menu" && parts.length === 1) return { name: "voice-menu" };
  if (parts[0] === "everything" && parts.length === 1) return { name: "everything" };
  if (parts[0] === "activity" && parts.length === 1) return { name: "activity" };
  if (parts[0] === "sessions" && parts.length === 1) return { name: "sessions", tab: "overview" };
  if (parts[0] === "sessions" && parts.length === 2 && (parts[1] === "list" || parts[1] === "map")) return { name: "sessions", tab: parts[1] };
  if (parts[0] === "sessions" && parts.length === 3 && parts[1] === "list") return { name: "sessions", tab: "list", open: parts[2] };
  if (parts[0] === "vision") {
    const project = parts[1] === "project" ? parts[2] : undefined;
    const [kind, id, intention] = parts.slice(project === undefined ? 1 : 3);
    const scope: VisionPlace = { name: "vision", ...(project === undefined ? {} : { project }) };
    if (kind === "milestone" && id) return { ...scope, landmark: id, ...(intention ? { intention } : {}) };
    if (kind === "synthesis" && id && project === undefined) return { ...scope, suggestion: id };
    return scope;
  }
  if (parts[0] === "diary" && parts.length === 1) return { name: "diary" };
  if (parts[0] === "brief" && parts.length === 1) return { name: "brief" };
  // Like a project's Settings, the row and field stay as written: the view says plainly when it has no such row.
  if (parts[0] === "settings") return { name: "settings", row: parts[1] ?? null, field: (parts[1] && parts[2]) || null };
  if (parts[0] === "p" && parts[1]) {
    const slug = parts[1];
    const [a, b] = [parts[2], parts[3]];
    if ((a === "thread" || a === "card") && b) return { name: "project", slug, tab: "map", sheet: { kind: a, id: b } };
    if ((a === "task" || a === "plan" || a === "proposal" || a === "doc") && b) {
      const session = a === "task" && parts[4] === "session";
      return { name: "project", slug, tab: a === "doc" ? "docs" : "map", sheet: session ? { kind: a, id: b, session } : { kind: a, id: b } };
    }
    // Settings keeps the row and field as written: the view says plainly when a link names one it doesn't have.
    if (a === "settings") return { name: "project", slug, tab: "settings", sheet: null, row: b ?? null, field: (b && parts[4]) || null };
    // A project's Experiments, or one of them by its name: the view says plainly when it has no such experiment.
    if (a === "experiments") return { name: "project", slug, tab: "experiments", sheet: null, experiment: b ?? null };
    const tab: Tab = a === "docs" || a === "crew" || a === "learned" || a === "library" || a === "history" || a === "velocity" || a === "site" ? a : "map";
    return { name: "project", slug, tab, sheet: null };
  }
  if (parts[0] === "projects") return { name: "portfolio" };
  if (parts[0] === "display" && parts.length === 1) return { name: "display" };
  if (parts[0] === "new" && parts.length === 1) return { name: "new" };
  if (parts[0] === "focus" && parts[1] === "card" && parts[2]) return { name: "board", step: null, focus: { kind: "card", id: parts[2] } };
  if (parts[0] === "focus" && parts[1] && parts[1] !== "card") return { name: "board", step: null, focus: { kind: "step", id: parts[1] } };
  if (parts[0] === "board" && parts[1]) return { name: "board", step: parts[1] };
  if (parts[0] === "focus" && parts.length === 1) return { name: "board", step: null, home: "full" };
  if (parts[0] === "zen" && parts.length === 1) return { name: "board", step: null, home: "zen" };
  if (parts[0] === "zen" && parts[1] === "talk" && parts.length === 2) return { name: "zen-talk" };
  if (parts[0] === "todo" && parts.length === 1) return { name: "todo" };
  if (parts[0] === "ask" && parts[1] && parts.length === 2) return { name: "ask", card: parts[1] };
  if (parts[0] === "zen" && parts[1] === "next" && parts.length === 2) return { name: "next" };
  if (parts[0] === "zen" && parts[1] === "start" && parts.length === 2) return { name: "board", step: null, home: "start" };
  return { name: "board", step: null };
}

export function href(place: Place): string {
  if (place.name === "board") {
    if (place.step) return `#/board/${encodeURIComponent(place.step)}`;
    if (place.focus) return place.focus.kind === "card" ? `#/focus/card/${encodeURIComponent(place.focus.id)}` : `#/focus/${encodeURIComponent(place.focus.id)}`;
    if (place.home) return { zen: "#/zen", start: "#/zen/start", full: "#/focus" }[place.home];
    return "#/";
  }
  if (place.name === "portfolio") return "#/projects";
  if (place.name === "display") return "#/display";
  if (place.name === "new") return "#/new";
  if (place.name === "remote") return "#/remote";
  if (place.name === "pair") return place.code ? `#/pair/${place.code}` : "#/pair";
  if (place.name === "learned") return "#/learned";
  if (place.name === "plugins") return "#/plugins";
  if (place.name === "lab") return place.experiment ? `#/lab/${encodeURIComponent(place.experiment)}` : "#/lab";
  if (place.name === "health") return "#/health";
  if (place.name === "velocity") return "#/velocity";
  if (place.name === "releases") return "#/releases";
  if (place.name === "scheduled") return "#/scheduled";
  if (place.name === "voice-menu") return "#/voice-menu";
  if (place.name === "everything") return "#/everything";
  if (place.name === "activity") return "#/activity";
  if (place.name === "sessions") return place.tab === "overview" ? "#/sessions" : `#/sessions/${place.tab}${place.tab === "list" && place.open ? `/${encodeURIComponent(place.open)}` : ""}`;
  if (place.name === "vision") {
    const base = place.project === undefined ? "#/vision" : `#/vision/project/${encodeURIComponent(place.project)}`;
    if (place.landmark) return `${base}/milestone/${encodeURIComponent(place.landmark)}${place.intention ? `/${encodeURIComponent(place.intention)}` : ""}`;
    return place.suggestion ? `${base}/synthesis/${encodeURIComponent(place.suggestion)}` : base;
  }
  if (place.name === "diary") return "#/diary";
  if (place.name === "zen-talk") return "#/zen/talk";
  if (place.name === "next") return "#/zen/next";
  if (place.name === "todo") return "#/todo";
  if (place.name === "ask") return `#/ask/${encodeURIComponent(place.card)}`;
  if (place.name === "brief") return "#/brief";
  if (place.name === "settings") return `#/settings${place.row ? `/${encodeURIComponent(place.row)}${place.field ? `/${encodeURIComponent(place.field)}` : ""}` : ""}`;
  const base = `#/p/${encodeURIComponent(place.slug)}`;
  if (place.sheet) return `${base}/${place.sheet.kind}/${encodeURIComponent(place.sheet.id)}${place.sheet.kind === "task" && place.sheet.session ? "/session" : ""}`;
  if (place.tab === "settings" && place.row) return `${base}/settings/${encodeURIComponent(place.row)}${place.field ? `/${encodeURIComponent(place.field)}` : ""}`;
  if (place.tab === "experiments" && place.experiment) return `${base}/experiments/${encodeURIComponent(place.experiment)}`;
  return place.tab === "map" ? base : `${base}/${place.tab}`;
}

export const go = (place: Place) => {
  window.location.hash = href(place).slice(1);
};

export function usePlace(): Place {
  const [place, setPlace] = useState(() => parse(window.location.hash));
  useEffect(() => {
    const on = () => setPlace(parse(window.location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return place;
}
