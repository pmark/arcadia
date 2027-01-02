/**
 * "Take me to ping settings": every screen Operator has, by the names the
 * operator would use for it. One catalogue for the message boxes, the voice and
 * the coordinator's show_screen, so a screen named to any of them opens the same.
 *
 * It opens a screen only for a whole phrase it knows ("show me the docs in
 * PPN"). Anything more ("open a pull request for the docs") isn't a screen's
 * name, so it goes to the coordinator as always. Opening a screen changes
 * nothing, and Back undoes it.
 */
import { go, href, parse, type Place, type Tab } from "../client/router.ts";
import type { PortfolioRow, RoomRow } from "../design/settingsRows.ts";
import { matchProject, normalize, type ProjectName } from "../voice/grammar.ts";
import { coordinatorAddresses } from "./personaNames.ts";

export interface Screen {
  /** What it is called, for "Opened …". */
  label: string;
  place: Place;
  /** The project on screen is to show its Plans beside or over the conversation, which has the same address. */
  plans?: boolean;
}

interface Entry extends Screen {
  /** Said whole, after normalize(): lower case, no punctuation. */
  names: readonly string[];
}

const at = (label: string, place: Place, ...names: string[]): Entry => ({ label, place, names: [normalize(label), ...names] });

const SCREENS: readonly Entry[] = [
  at("Home", { name: "board", step: null }, "home screen", "main screen", "start screen", "rovers"),
  at("To-do list", { name: "todo" }, "todo", "todos", "todo list", "to dos", "to do"),
  at("Next step", { name: "next" }, "next best step", "best next step"),
  at("Brief", { name: "brief" }, "morning brief", "daily brief", "todays brief"),
  at("Focus", { name: "board", step: null, home: "full" }, "focus board", "board", "full view"),
  at("Calm view", { name: "board", step: null, home: "zen" }),
  at("Start something", { name: "board", step: null, home: "start" }),
  at("Talk with Arcadia", { name: "zen-talk" }),
  at("Projects", { name: "portfolio" }, "all projects", "project list", "list of projects", "portfolio"),
  at("New project", { name: "new" }),
  at("Everything", { name: "everything" }, "everything list", "whole list", "full list", "overview"),
  at("Activity", { name: "activity" }, "recent activity"),
  at("Sessions", { name: "sessions", tab: "overview" }, "agent sessions", "all sessions", "agents", "running agents"),
  at("Session list", { name: "sessions", tab: "list" }, "list of sessions"),
  at("Session map", { name: "sessions", tab: "map" }, "map of sessions"),
  at("Releases", { name: "releases" }),
  at("Velocity", { name: "velocity" }, "portfolio velocity"),
  at("Scheduled work", { name: "scheduled" }, "schedule", "schedules", "reminders", "scheduled jobs", "repeating jobs"),
  at("Learned", { name: "learned" }, "learnings", "lessons", "what arcadia has learned", "what arcadia learned", "what youve learned"),
  at("Plugins", { name: "plugins" }, "plugin settings"),
  at("Lab", { name: "lab" }, "lab experiments"),
  at("Health and status", { name: "health" }, "health", "health status", "system health", "system status"),
  at("Vision", { name: "vision" }, "portfolio vision", "vision board"),
  at("Operator diary", { name: "diary" }, "diary"),
  at("Voice menu", { name: "voice-menu" }),
  at("Room display", { name: "display" }, "big screen display"),
  at("Remote", { name: "remote" }, "phone remote"),
  at("Pair", { name: "pair", code: null }, "pairing", "pair a phone", "pair my phone"),
  at("Settings", { name: "settings", row: null, field: null }, "shared settings", "portfolio settings", "all settings", "arcadia settings", "operator settings", "settings shared by every project")
];

/** What each Settings row is called. A new row doesn't compile until it has names. "… settings" is understood for every one. */
const PORTFOLIO_NAMES: Record<PortfolioRow, readonly [label: string, ...names: string[]]> = {
  autopilot: ["Autopilot", "autopilot switch", "off switch", "loop switch"],
  triage: ["Triage", "triage switch"],
  starts: ["Agents' steps"],
  agents: ["Coding agents", "coding agent", "agent"],
  models: ["Models and effort", "models", "model", "effort"],
  names: ["Agent names", "names of agents"],
  push: ["Push channels", "push", "notification channels", "push notifications"],
  pings: ["What pings me", "pings", "ping", "notifications", "notification", "alerts"],
  digest: ["Ping at most", "ping limit", "ping digest"],
  filing: ["Message filing", "filing test", "filing"],
  "app-link": ["App address", "app link"]
};
const ROOM_NAMES: Record<RoomRow, readonly [label: string, ...names: string[]]> = {
  name: ["Name", "project name"],
  instructions: ["Standing instructions", "instructions", "project instructions"],
  repository: ["Repository and folder", "repository", "repo", "folder"],
  review: ["Review skill", "code review", "review"],
  push: ["Push channels", "push"],
  caps: ["Autopilot caps", "caps", "autopilot limits", "limits", "autopilot", "daily cap"],
  look: ["Look", "project colors", "project colours", "colors", "colours", "project look"],
  icon: ["App icon", "icon", "project icon"],
  links: ["Where it runs", "project links", "links"]
};
const TAB_NAMES: Record<Exclude<Tab, "map">, readonly [label: string, ...names: string[]]> = {
  docs: ["Docs", "documents", "documentation"],
  crew: ["Crew", "team"],
  learned: ["Learned", "learnings", "lessons"],
  library: ["Library", "files"],
  history: ["History", "whole conversation", "conversation history", "chat history"],
  velocity: ["Velocity"],
  settings: ["Settings", "project settings"],
  site: ["Site", "website", "web site"],
  experiments: ["Experiments"]
};

const saidAs = (phrase: string, names: readonly string[]) => names.some((n) => normalize(n) === phrase);
/** The phrase, and when it ends in "settings", what comes before that: "ping settings" is the ping row. */
const settingOf = (phrase: string) => /^(.+) settings?$/.exec(phrase)?.[1] ?? null;
const row = (phrase: string, names: readonly string[]) => saidAs(phrase, names) || saidAs(settingOf(phrase) ?? "", names);

function shared(phrase: string): Screen | null {
  const hit = SCREENS.find((s) => s.names.includes(phrase));
  if (hit) return { label: hit.label, place: hit.place };
  // "Shared velocity", inside a project, is every project's.
  const every = /^(?:shared|portfolio) (.+)$/.exec(phrase)?.[1];
  if (every) return shared(every);
  for (const [id, names] of Object.entries(PORTFOLIO_NAMES)) if (row(phrase, names)) return { label: `Settings, ${names[0]}`, place: { name: "settings", row: id, field: null } };
  return null;
}

/** Rows too plainly named to open without "settings": "show me the name" is a question. */
const NEEDS_SETTINGS: readonly RoomRow[] = ["name", "look", "review", "links", "repository"];

function inProject(phrase: string, { slug, title }: ProjectName): Screen | null {
  const base = { name: "project", slug, sheet: null } as const;
  for (const [tab, names] of Object.entries(TAB_NAMES)) if (saidAs(phrase, names)) return { label: `${title}, ${names[0]}`, place: { ...base, tab: tab as Tab } };
  if (phrase === "plans" || phrase === "map") return { label: `${title}, Plans`, place: { ...base, tab: "map" }, plans: true };
  if (phrase === "vision") return { label: `${title}, Vision`, place: { name: "vision", project: slug } };
  for (const [id, names] of Object.entries(ROOM_NAMES) as [RoomRow, readonly string[]][]) {
    const asked = NEEDS_SETTINGS.includes(id) ? saidAs(settingOf(phrase) ?? "", names) || (normalize(names[0]) === phrase && phrase.includes(" ")) : row(phrase, names);
    if (asked) return { label: `${title} settings, ${names[0]}`, place: { ...base, tab: "settings", row: id, field: null } };
  }
  return null;
}

/**
 * Said in a box that already talks to a project, these may ask about the thing
 * itself ("show me the icon"), so there they open the project's own screens
 * only with "screen", "page" or "settings" said too.
 */
const LOOK = /^(?:(?:can|could|would|will) you |(?:id|i would) like (?:you )?to |i (?:want|need) (?:you )?to |lets |let me )?(?:show|see|view|find|where is|where are|wheres|where (?:do|can) i (?:find|see)) /;
const ASK = /^(?:(?:can|could|would|will) you |(?:id|i would) like (?:you )?to |i (?:want|need) (?:you )?to |lets |let me )?(?:(?:go|navigate|jump|switch|get)(?: back)?(?: over)? to|go|take me(?: back)? to|take me|bring me to|bring up|pull up|open up|open|show me|show|see|view|where is|where are|wheres|where (?:do|can) i (?:find|see|change|set|edit|turn on|turn off|switch on|switch off)) (.+)$/;
/** "Change my ping settings" is asking for a screen; "change the look" is asking for work. */
const CHANGE = /^(?:(?:id|i would) like to |i (?:want|need) to |let me )?(?:change|edit|adjust) (.+ settings?)$/;

/** Names the phrase may be, most exact first: as said, then without "screen" and its like. */
const readings = (phrase: string) => {
  const bare = phrase.replace(/^(?:(?:the|my|our|this|all the) )+/, "").replace(/^(?:a |current )?project (?=docs|crew|learned|library|history|velocity|settings|site|experiments|.+ settings$)/, "").trim();
  const short = bare.replace(/ (?:screen|page|view|tab)$/, "");
  return [...new Set([phrase, bare, short])].filter(Boolean);
};

const plain = (said: string) => {
  // "PPN's docs" is "PPN docs": normalize() alone would run the s into the name.
  const words = normalize(said.replace(/(?<!\bwhere)['’]s\b(?=\s+\S)/giu, ""));
  const names = coordinatorAddresses().concat("coe", "arcadia", "operator").map((n) => normalize(n)).filter(Boolean);
  const rest = words.replace(new RegExp(`^(?:(?:hey|hi|ok|okay) )?(?:${names.join("|")}) (?=\\S)`), "").replace(/^(?:hey|ok|okay) /, "");
  // "Coe, open settings" is said to Coe; "operator settings" is a name.
  return ASK.test(rest) || CHANGE.test(rest) ? rest : words;
};
const askedFor = (words: string, bare: boolean) => (CHANGE.exec(words) ?? ASK.exec(words))?.[1] ?? (bare && words.split(" ").length <= 6 ? words : null);

export interface ScreenAsk {
  projects: readonly ProjectName[];
  /** The project on screen, whose own docs and settings a plain "docs" or "settings" means. */
  here?: string | null;
  /** No project is being talked to, so the words may be only a screen's name ("ping settings"), with no "take me to". */
  bare?: boolean;
}

/** The screen these words ask for, or null when they ask for anything else. */
export function screenAsked(said: string, { projects, here = null, bare = false }: ScreenAsk): Screen | null {
  const words = plain(said);
  const asked = askedFor(words, bare);
  if (!asked) return null;
  const named = bare && asked === words;
  const asksAbout = !bare && !!here && LOOK.test(words) && !/\b(?:screen|page|view|tab|plans|settings?)$/.test(words);
  const list = [...projects];
  // The project on screen is known even while the names aren't.
  const own = here ? (list.find((p) => p.slug === here) ?? { slug: here, title: here }) : null;
  // As said first: a project's own name may end in "now".
  const phrases = [...new Set([...readings(asked), ...readings(asked.replace(/ (?:now|for me|again)$/, ""))])];

  for (const phrase of phrases) {
    const mine = own && inProject(phrase, own);
    if (mine && asksAbout) return null;
    const hit = mine ?? shared(phrase);
    if (hit) return hit;
  }
  for (const phrase of phrases) {
    // A project by its whole name, or a screen of it: "docs in PPN", "PPN docs", "settings for PPN".
    const slug = matchProject(phrase, list, true);
    const project = slug ? list.find((p) => p.slug === slug) : null;
    if (project) return { label: project.title, place: { name: "project", slug: project.slug, tab: "map", sheet: null } };
    const said = phrase.split(" ");
    for (let n = 1; n < said.length; n += 1) {
      const [head, tail] = [said.slice(0, n).join(" "), said.slice(n).join(" ")];
      const where = /^(?:in|for|of|on|at) (.+)$/.exec(tail);
      // "Docs for Arcade" alone may be work to do; "open the docs for Arcade" isn't.
      if (where && named) continue;
      const [name, screen] = where ? [where[1], head] : [head, tail];
      const of = matchProject(name, list, true);
      const room = of ? list.find((p) => p.slug === of) : undefined;
      if (!room) continue;
      const hit = readings(screen).map((s) => inProject(s, room)).find((s) => s !== null);
      if (hit && asksAbout) return null;
      // Its plans have no address of their own: from elsewhere, the project opens.
      if (hit?.plans) return room.slug === here ? hit : { label: room.title, place: hit.place };
      if (hit) return hit;
    }
  }
  return null;
}

/** Opens it. False when it was already on screen. */
export function openScreen(screen: Screen): boolean {
  const same = href(parse(window.location.hash)) === href(screen.place);
  if (!same) go(screen.place);
  if (screen.plans) window.dispatchEvent(new CustomEvent("arcadia:pane", { detail: "map" }));
  return !same || !!screen.plans;
}

/** What the coordinator can link to, for when it names one that isn't here. */
export const screenNames = (): string[] => [...SCREENS.map((s) => s.label), ...Object.values(PORTFOLIO_NAMES).map(([label]) => `${label} settings`), ...Object.values(TAB_NAMES).map(([label]) => `a project's ${label}`), ...Object.values(ROOM_NAMES).map(([label]) => `a project's ${label} settings`)];

export const screenHref = (screen: Screen): string => href(screen.place);
