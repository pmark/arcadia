/**
 * The Lab (server/lab.ts): one repository of quick experiments, each a page in
 * experiments/<name>/ that opens at once from the Operator app at /lab/<name>/.
 * Arcadia makes the repository from templates/lab/, starts experiments, and
 * graduates one into a Project of its own.
 */
import { MAX_PICTURES } from "./ask.ts";

/** Under the operator API prefix. */
export const LAB_PATH = "/lab";
export const LAB_SET_UP_PATH = "/lab/set-up";
export const LAB_EXPERIMENTS_PATH = "/lab/experiments";
export const LAB_GRADUATE_PATH = "/lab/graduate";
export const LAB_PREVIEW_PATH = "/lab/preview";
/** The experiment page's message box: the operator's words to Rowan about one experiment. */
export const LAB_ASK_PATH = "/lab/ask";
/** Where the host serves experiments, outside the API: /lab/<name>/, or /lab/@<project>/<name>/ for a project's. */
export const LAB_PAGES_PREFIX = "/lab/";
/** GET answers { on: true } while the Lab is on this host; 503 when ARCADIA_LAB=0 turned it off. */
export const LAB_ON_PATH = "/lab/on";
/**
 * A project's Experiments switch (docs/proposals/lab-in-any-project.md, step 2): GET ?project=<slug>
 * reads it, POST { project, on } turns it on (refused, with the reason, while the project's published
 * folder could include experiments) or off (hides them; deletes nothing).
 */
export const LAB_EXPERIMENTS_ON_PATH = "/lab/experiments-on";
/** Keep it: one ordinary task in the project, naming the experiment and the revision tried. */
export const LAB_KEEP_PATH = "/lab/keep";

/** Where a project keeps starters of its own: experiments/_starters/<id>/ with an index.html and a starter.json ({ "title" }). */
export const PROJECT_STARTERS_DIR = "experiments/_starters";

/** Who can read a project's repository, as GitHub says: anyone ("public"), only those let in ("private"), nobody else ("local", not on GitHub), or not known just now. */
export type RepoVisibility = "public" | "private" | "local" | "unknown";

/** A starter a new experiment can begin from: the Lab's page or game, or one the project offers. */
export interface StarterChoice {
  id: string;
  title: string;
  /** True for one from the project's own experiments/_starters/. */
  own?: true;
}

export interface ProjectExperimentsState {
  project: string;
  title: string;
  on: boolean;
  /**
   * Why Experiments can't be on now, or null: the project's published folder (or its deploy
   * settings) could include them. While off, turning on is refused for it; while on, nothing new starts.
   */
  refused: string | null;
  /** Who can read what an experiment commits. "public" is said before the first one. */
  visibility: RepoVisibility;
  /** The page, the game and the project's own starters. */
  starters: StarterChoice[];
}

export interface ExperimentsSwitchRequest {
  project: string;
  on: boolean;
}

export interface KeepRequest {
  /** "@<project>/<name>": Keep it is for a project's experiment. */
  name: string;
}

/** An experiment's folder name, and the store's name for it. */
export const EXPERIMENT_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
/**
 * Which experiment, and whose: a Lab experiment by its name alone ("maze", as always), or a
 * project's experiment as "@<project slug>/<name>" ("@arcade/maze"). The two never collide, so
 * each has its own address, token, saves and idea board.
 */
export const EXPERIMENT_REF = /^(?:@([a-z0-9][a-z0-9-]{0,62})\/)?([a-z0-9][a-z0-9-]{0,62})$/;

/** The owner and name an experiment's reference reads, or null. The project is null for the Lab's own. */
export function parseExperimentRef(ref: string): { project: string | null; name: string } | null {
  const m = EXPERIMENT_REF.exec(ref);
  return m ? { project: m[1] ?? null, name: m[2] } : null;
}

/** "maze" for the Lab's, "@arcade/maze" for a project's. */
export function experimentRef(project: string | null, name: string): string {
  return project ? `@${project}/${name}` : name;
}

/** The branch a project's new experiment starts on, with a pull request: never the project's main. */
export function experimentBranch(name: string): string {
  return `experiment/${name}`;
}

const REPO = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}\/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$/;
const REPO_NAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$/;

export interface LabExperiment {
  name: string;
  title: string;
  /** One line on what it is for, or "". */
  about: string;
  /** On this host: /lab/<name>/. */
  href: string;
  /** Once the Lab is deployed: its public address, else null. */
  share: string | null;
  /** The Project it became, when graduated. */
  graduated: { slug: string; title: string } | null;
  /** A project's experiment the operator kept: the ordinary task that works it into the project. */
  kept?: { task: string; title: string } | null;
  /**
   * The Lab Project's open tasks for it: those whose title, words or checks
   * name its folder (experiments/<name>/), as the tasks a new experiment
   * starts do. Absent from older hosts.
   */
  tasks?: LabTask[];
}

export interface LabTask {
  /** The task's id in the Lab Project (its sheet is #/p/<lab slug>/task/<id>). */
  id: string;
  title: string;
  /** "done": finished, its work not merged yet (its pull request is waiting), so its replies stay on the page. */
  status: "ready" | "running" | "needs-you" | "failed" | "done";
}

export interface LabView {
  /** The Lab Project, or null before it is set up. */
  lab: {
    slug: string;
    title: string;
    /** The folder with the home folder written as ~. */
    shown: string;
    /** owner/name on GitHub, or null while it lives only on this host. */
    github: string | null;
    /** Where it is deployed (lab.json "url"), or null. */
    url: string | null;
  } | null;
  experiments: LabExperiment[];
  /** Where a new Lab goes by default, shown with ~. */
  suggestedFolder: string;
  /** The signed-in GitHub account on the host, for the repository's owner; null when gh isn't signed in. */
  githubLogin: string | null;
  /** Why the Lab's folder didn't take GitHub's latest on the last check, or null. */
  notice: string | null;
  /** The Lab's open pull requests on GitHub, to preview before merging. Empty off GitHub. */
  pulls: LabPull[];
  /**
   * Workers' own copies of the Lab on this host (the crew's git worktrees), to try
   * their changes before any pull request exists. Gone once the worker's folder is.
   */
  copies: LabCopy[];
  /** Your site (#/lab/site) is available. Absent with ARCADIA_LAB_SITE=0. */
  site?: true;
}

export interface LabPull {
  number: number;
  title: string;
  /** The pull request on GitHub. */
  url: string;
  /** The experiments whose folders it changes (experiments/<name>/…). Absent from older hosts. */
  experiments?: string[];
}

/** The experiment folders a list of changed paths touches, each once, in order. */
export function experimentsChanged(paths: readonly string[]): string[] {
  return [...new Set(paths.map((f) => /^experiments\/([^/]+)\//.exec(f)?.[1]).filter((n): n is string => !!n && EXPERIMENT_NAME.test(n)))];
}

/** Whether a task's words name an experiment's folder, experiments/<name>/ (the slash keeps "tide" from matching "tide-clock"). */
export function namesExperiment(text: string, name: string): boolean {
  return text.includes(`experiments/${name}/`);
}

/** A worker's copy of the Lab: a git worktree of the Lab's repository on this host. */
export interface LabCopy {
  /** Stable while the copy lives: 12 hex characters. */
  id: string;
  /** Its branch, or "" when detached. */
  branch: string;
  /** Its latest commit's subject, or "". */
  subject: string;
  /** When its latest commit was made (ISO), or null. */
  at: string | null;
}

/** Preview a pull request by number, or a worker's copy by its id. */
export type PreviewRequest = { pr: number } | { copy: string };

export const COPY_ID = /^[0-9a-f]{12}$/;

export interface LabSetUpRequest {
  /** The folder to make the Lab in; empty for the projects root. */
  folder?: string | null;
  /** The new folder's name (also the repository's name). */
  name: string;
  /** owner/name for a new private GitHub repository, or null to keep it on this host only. */
  github: string | null;
}

export interface NewExperimentRequest {
  name: string;
  /**
   * The project it belongs to, when not the Lab: one whose Experiments are on (off for every
   * project until the operator turns them on). It starts on its own branch with a pull request.
   */
  project?: string;
  title: string;
  /** The operator's idea, in their words. Empty makes only the starter page. */
  idea: string;
  /** What it starts from: a plain page (the default), the game starter (templates/lab-starters/game) or, in a project, one of its own starters. */
  starter?: StarterId;
  /** Pictures held on the host (contract/ask.ts), saved with the experiment as the operator's references. */
  pictures?: string[];
  /** In a project whose repository is public: the operator was told that anyone can read it. */
  publicSeen?: true;
}

/** The starters a new experiment can begin from, beside the plain page. */
export const LAB_STARTERS = ["page", "game"] as const;
export type LabStarter = (typeof LAB_STARTERS)[number];
/** The Lab's own starters, or a project's (its starter's folder name). */
export type StarterId = LabStarter | (string & {});

export interface GraduateRequest {
  /** The experiment's reference: its name in the Lab, or "@<project>/<name>" (its new folder goes beside that project's). */
  name: string;
  /** owner/name for the new private repository, or null to keep it on this host only. */
  github: string | null;
  /** The new folder's name, beside the Lab's. */
  folder: string;
}

export interface LabReport {
  /** What was done, one plain sentence each, in order. */
  did: string[];
  /** Where to go next: the experiment's page, or the new Project. */
  href: string | null;
  /** Pages to open, for a preview: one per experiment the pull request changes. */
  links?: { title: string; href: string }[];
  /** The task a message to Rowan started, for the page to show at once. */
  task?: LabTask;
}

/** The operator's words to Rowan about one experiment. */
export interface LabAskRequest {
  /** The experiment's reference: its name in the Lab, or "@<project>/<name>". */
  name: string;
  words: string;
  /** Pictures held on the host (contract/ask.ts), saved in the experiment's notes/ for the crew to look at. */
  pictures?: string[];
}

/** Where an experiment keeps the operator's pictures: committed with it, so a worker's copy has them. */
export const LAB_NOTES_DIR = "notes";
/** Held picture ids (pictures.ts): 32 hex characters. */
const HELD_ID = /^[0-9a-f]{32}$/;

function pictureIds(body: { pictures?: unknown }): string[] {
  if (body.pictures === undefined || body.pictures === null) return [];
  if (!Array.isArray(body.pictures) || body.pictures.some((p) => typeof p !== "string" || !HELD_ID.test(p))) throw new Error("Those pictures weren't held here; add them again.");
  if (body.pictures.length > MAX_PICTURES) throw new Error(`Up to ${MAX_PICTURES} pictures at a time.`);
  return [...new Set(body.pictures as string[])];
}

/** The longest message the page sends. */
export const LAB_ASK_MAX = 4000;

/** A task's title from the operator's words: their first line, cut at a word to 80 characters. */
export function askTitle(words: string): string {
  const line = words.trim().split("\n")[0].trim().replace(/\s+/g, " ");
  if (line.length <= 80) return line;
  const cut = line.slice(0, 79);
  const space = cut.lastIndexOf(" ");
  return `${(space > 40 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?-]+$/, "")}…`;
}

/** "Mood Rings!" → "mood-rings". */
export function experimentName(title: string): string {
  return (
    title
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 63)
      .replace(/-+$/g, "") || "experiment"
  );
}

type Body = Record<string, unknown>;

function text(body: Body, key: string, max: number, required: boolean): string {
  const value = body[key];
  if (value === undefined || value === null || value === "") {
    if (required) throw new Error(`${key} is required`);
    return "";
  }
  if (typeof value !== "string" || value.length > max) throw new Error(`${key} is invalid`);
  return value.trim();
}

function github(body: Body): string | null {
  const value = text(body, "github", 200, false);
  if (!value) return null;
  if (!REPO.test(value)) throw new Error("A GitHub repository reads owner/name, like octocat/lab.");
  return value;
}

/** The set-up request from a JSON body, or why not. */
export function checkSetUp(input: unknown): LabSetUpRequest | string {
  try {
    const body = (input ?? {}) as Body;
    const name = text(body, "name", 100, true);
    if (!REPO_NAME.test(name)) return "The folder name can use letters, numbers, dots, dashes and underscores.";
    return { folder: text(body, "folder", 1000, false) || null, name, github: github(body) };
  } catch (error) {
    return (error as Error).message;
  }
}

export function checkNewExperiment(input: unknown): NewExperimentRequest | string {
  try {
    const body = (input ?? {}) as Body;
    const title = text(body, "title", 80, true);
    const name = text(body, "name", 63, false) || experimentName(title);
    if (!EXPERIMENT_NAME.test(name) || name === "_lab") return "A short name is small letters, numbers and dashes.";
    const starter = text(body, "starter", 63, false) || "page";
    const project = text(body, "project", 63, false);
    if (project && !EXPERIMENT_NAME.test(project)) return "That isn't a project's short name.";
    // A project may offer starters of its own; the Lab has the page and the game.
    if (!(LAB_STARTERS as readonly string[]).includes(starter) && !(project && EXPERIMENT_NAME.test(starter))) return project ? "That isn't one of this project's starters." : "A starter is a page or a game.";
    const pictures = pictureIds(body);
    if (body.publicSeen !== undefined && body.publicSeen !== true) return "publicSeen is invalid";
    return { name, title, idea: text(body, "idea", 4000, false), ...(starter !== "page" ? { starter } : {}), ...(pictures.length ? { pictures } : {}), ...(project ? { project } : {}), ...(project && body.publicSeen === true ? { publicSeen: true as const } : {}) };
  } catch (error) {
    return (error as Error).message;
  }
}

export function checkGraduate(input: unknown): GraduateRequest | string {
  try {
    const body = (input ?? {}) as Body;
    // A Lab experiment's name, or a project's "@<project>/<name>".
    const name = text(body, "name", 128, true);
    if (!EXPERIMENT_REF.test(name)) return "That isn't an experiment's name.";
    const folder = text(body, "folder", 100, true);
    if (!REPO_NAME.test(folder)) return "The folder name can use letters, numbers, dots, dashes and underscores.";
    return { name, github: github(body), folder };
  } catch (error) {
    return (error as Error).message;
  }
}

export function checkLabAsk(input: unknown): LabAskRequest | string {
  const body = (input ?? {}) as { name?: unknown; words?: unknown; pictures?: unknown };
  if (typeof body.name !== "string" || !EXPERIMENT_REF.test(body.name)) return "That isn't an experiment's name.";
  let pictures: string[];
  try {
    pictures = pictureIds(body);
  } catch (error) {
    return (error as Error).message;
  }
  const words = typeof body.words === "string" ? body.words.trim() : "";
  if (body.words !== undefined && typeof body.words !== "string") return "Say what to change.";
  if (!words && !pictures.length) return "Say what to change.";
  if (words.length > LAB_ASK_MAX) return `Keep it under ${LAB_ASK_MAX} characters.`;
  return { name: body.name, words: words || LAB_PICTURES_ONLY, ...(pictures.length ? { pictures } : {}) };
}

/** The words of a message that is only pictures. */
export const LAB_PICTURES_ONLY = "Change it to match the pictures I added.";

export function checkPreview(input: unknown): PreviewRequest | string {
  const body = (input ?? {}) as { pr?: unknown; copy?: unknown };
  if (body.copy !== undefined) return typeof body.copy === "string" && COPY_ID.test(body.copy) ? { copy: body.copy } : "Say which worker's copy (its id).";
  const pr = body.pr;
  return typeof pr === "number" && Number.isInteger(pr) && pr > 0 && pr < 10_000_000 ? { pr } : "Say which pull request (its number).";
}

export function checkExperimentsSwitch(input: unknown): ExperimentsSwitchRequest | string {
  const body = (input ?? {}) as { project?: unknown; on?: unknown };
  if (typeof body.project !== "string" || !EXPERIMENT_NAME.test(body.project)) return "That isn't a project's short name.";
  if (typeof body.on !== "boolean") return "Say on or off.";
  return { project: body.project, on: body.on };
}

export function checkKeep(input: unknown): KeepRequest | string {
  const body = (input ?? {}) as { name?: unknown };
  const ref = typeof body.name === "string" ? parseExperimentRef(body.name) : null;
  if (!ref?.project) return "Keep it is for a project's experiment (@<project>/<name>).";
  return { name: experimentRef(ref.project, ref.name) };
}
