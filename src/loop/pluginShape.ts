/**
 * What the host and the browser both know about plugins: the view, one change
 * and its check. No file or network access; the host side is plugins.ts.
 */
export const PLUGIN_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const PLUGIN_ID_MAX = 40;
export const PLUGIN_INPUT_MAX = 3000;

/** One-press work a plugin offers: the operator types a few words, and a task starts in the Project they pick. */
export interface PluginStartView {
  id: string;
  label: string;
  /** What the operator types, asked as a question or a short instruction. */
  prompt: string;
  /** Who does it: a crew id. */
  persona: string;
  /** The task's title; {input} is the first line of what the operator typed. */
  title: string;
  /** The plugin's skill its worker follows. */
  skill: string | null;
  /** What its worker is told done means. */
  acceptance: string[];
  /** Tools its worker may use without asking, beyond a worker's usual ones. */
  allowTools: string[];
}

/** A service or program a plugin connects workers to (an MCP server). */
export interface PluginConnectionView {
  name: string;
  /** "program" runs on this computer as the operator; "address" is a service reached over the web. */
  kind: "program" | "address";
  /** The command line, or the address. */
  runs: string;
  /** What it is started with: settings and headers as written, and the names of those read from this computer. */
  settings: string[];
  /** Its tools that need no asking; every other one asks on a card. */
  allow: string[];
  /** Environment names it needs that this host doesn't have set. Workers go without the connection until it has. */
  missing: string[];
}

export interface PluginView {
  id: string;
  title: string;
  summary: string;
  version: string | null;
  /** "built-in" ships with Arcadia and was reviewed there; "added" was copied in on this host. */
  source: "built-in" | "added";
  /** changed: its files differ from what the operator turned on, so nothing of it is used. broken: it can't be read. */
  state: "on" | "off" | "changed" | "broken";
  /** Why it is broken, in one line. */
  problem: string | null;
  /** The operator's "on" is still on record, also when it is changed or broken: turning it off clears that. */
  recorded: boolean;
  /** The Projects it is on for; null means every Project. */
  projects: string[] | null;
  /** Names exactly the files shown here; turning on sends it back, so what runs is what was read. */
  fingerprint: string;
  /** Standing rules it gives workers and the coordinator, as written. */
  rules: string | null;
  /** text is the skill as its workers read it, whole. */
  skills: { name: string; description: string; file: string; text: string }[];
  starts: PluginStartView[];
  connections: PluginConnectionView[];
  /** Its other files, by path: not shown here, but a skill or a connection can use them. */
  others: string[];
}

export interface PluginsView {
  plugins: PluginView[];
  /** False when this host can't start work from the app. */
  canStart: boolean;
  /** False when this page was opened in a way that can't show a press is the operator's; the terminal still can change them. */
  canChange: boolean;
}

export type PluginChange =
  | { op: "add"; folder: string }
  | { op: "on"; id: string; fingerprint: string; projects: string[] | null }
  | { op: "off"; id: string }
  | { op: "remove"; id: string };

export interface PluginStartRequest {
  id: string;
  start: string;
  project: string;
  input: string;
}

const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const isId = (value: unknown): value is string => typeof value === "string" && value.length <= PLUGIN_ID_MAX && PLUGIN_ID.test(value);

/** One change from the page, checked, or why it isn't one. */
export function checkPluginChange(body: unknown): PluginChange | string {
  if (!body || typeof body !== "object") return "A JSON body is required.";
  const b = body as Record<string, unknown>;
  if (b.op === "add") {
    if (typeof b.folder !== "string" || !b.folder.trim() || b.folder.length > 1000) return "Say which folder holds the plugin.";
    return { op: "add", folder: b.folder.trim() };
  }
  if (!isId(b.id)) return "id must name a plugin.";
  if (b.op === "off" || b.op === "remove") return { op: b.op, id: b.id };
  if (b.op !== "on") return "op must be add, on, off or remove.";
  if (typeof b.fingerprint !== "string" || !/^[0-9a-f]{64}$/.test(b.fingerprint)) return "fingerprint must name the files that were shown.";
  if (b.projects === null || b.projects === undefined) return { op: "on", id: b.id, fingerprint: b.fingerprint, projects: null };
  if (!Array.isArray(b.projects) || b.projects.length === 0 || b.projects.length > 200 || !b.projects.every((slug) => typeof slug === "string" && SLUG.test(slug))) return "Pick at least one project, or every project.";
  return { op: "on", id: b.id, fingerprint: b.fingerprint, projects: [...new Set(b.projects as string[])] };
}

export function checkPluginStart(body: unknown): PluginStartRequest | string {
  if (!body || typeof body !== "object") return "A JSON body is required.";
  const b = body as Record<string, unknown>;
  if (!isId(b.id) || !isId(b.start)) return "id and start must name a plugin and one of its starts.";
  if (typeof b.project !== "string" || !SLUG.test(b.project)) return "Pick a project.";
  if (typeof b.input !== "string" || !b.input.trim()) return "Say a few words first.";
  if (b.input.length > PLUGIN_INPUT_MAX) return `Keep it under ${PLUGIN_INPUT_MAX} characters.`;
  return { id: b.id, start: b.start, project: b.project, input: b.input.trim() };
}
