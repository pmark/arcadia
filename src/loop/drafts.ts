/**
 * A Project's draft: one evolving Design and, once concrete steps appear, its
 * linked draft Plan. Operator and connected coding agents (Claude Code, Codex,
 * OpenCode) read and change the same draft through the CLI (`arcadia loop
 * draft …`) and the Operator API (/drafts), both over this one service.
 *
 * What it is, and what it is not:
 * - Discovery, never authority. Nothing here approves, starts, launches,
 *   raises a card or writes a governed document. It never reads or writes a
 *   Project's plans or tasks: the draft Plan is a view of the Design's step
 *   items, always status "draft". Turning it into a loop Plan is an explicit
 *   act elsewhere (promote, approve), outside capture.
 * - Consent first. A surface (the operator's, or the coding agents') captures
 *   nothing until the operator turned capture on for that Project and scope.
 *   Unknown, ambiguous or excluded Projects, and private turns, persist nothing.
 * - Agent Ask's receipt rules, on loop state. Every write carries a request id:
 *   the same id and content replays the same receipt; the same id with other
 *   content is refused. Receipts are typed and list what was not done.
 *
 * Storage: <stateDir>/drafts/<slug>.json, an append-only list of compact
 * changes (each the ops of one request, its base revision and author), under
 * the store's file lock with atomic writes. The current Design is the fold of
 * those changes, so a restart reproduces it exactly, and no model is needed to
 * reconcile: merging is a fixed rule per field.
 *
 * Merging (base revision B, head H):
 * - add: always applies; the new item's id comes from the request id, so a
 *   replay names the same item.
 * - edit: per field. A field nobody changed after B takes the new value and
 *   clears its conflicts if the author saw them all. A new write that would
 *   clear an unseen conflict is refused. A field someone else changed after B
 *   keeps its value and preserves the new one as an attributed conflict.
 * - remove: refused as stale when anyone changed the item after B.
 * - restore: brings back a dropped passing idea with its id and its links;
 *   only the operator, and refused as stale like remove.
 * - title: the Design's title, merged like a field.
 * A request whose ops change nothing records no revision (coalesced).
 *
 * Related ideas (F08): when the operator keeps an idea, the host links it to
 * the live ideas on the same shelf that share its wording (relatedIdeaIds) and
 * records those ids in the stored add, so the links are host records: they
 * read back after a reload and on another device. A link is between two
 * ideas; the view shows it on both, and only while both are on the shelf.
 * An add recorded before links were stored gets the same rule on replay.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { redactSecrets } from "../sessions/validationEvidence.js";
import { assertSlug, withFileLock, writeJsonAtomic, type LoopStore } from "./store.js";
import type { LoopProject } from "./types.js";

export const DRAFT_SCHEMA = "arcadia-project-draft-v1" as const;

export const DRAFT_ITEM_KINDS = ["choice", "constraint", "suggestion", "artifact", "step", "idea"] as const;
export type DraftItemKind = (typeof DRAFT_ITEM_KINDS)[number];

/** Who changed the draft. The operator's surface, or a connected coding agent. */
export const DRAFT_SURFACES = ["operator", "claude", "codex", "opencode"] as const;
export type DraftSurface = (typeof DRAFT_SURFACES)[number];
export interface DraftAuthor {
  surface: DraftSurface;
  /** An optional short label, e.g. a persona or session name. */
  name?: string;
}

/** Consent is per Project and per scope: the operator's own surface, or the coding agents. */
export const DRAFT_SCOPES = ["operator", "agents"] as const;
export type DraftScope = (typeof DRAFT_SCOPES)[number];
export interface DraftConsentEntry {
  state: "on" | "off";
  at: string;
  /** Where it was set: "operator-app" or "cli". */
  via: string;
}

export type DraftField = "text" | "ref" | "refRevision";
const FIELDS: readonly DraftField[] = ["text", "ref", "refRevision"];

export type DraftOp =
  | { op: "add"; kind: DraftItemKind; text: string; ref?: string; refRevision?: string; source?: string; related?: string[] }
  | { op: "edit"; id: string; text?: string; ref?: string; refRevision?: string }
  | { op: "remove"; id: string }
  | { op: "restore"; id: string }
  | { op: "title"; text: string };

export interface DraftConflict {
  field: DraftField | "title";
  /** The value that was not kept. */
  value: string;
  by: DraftAuthor;
  revision: number;
}

export interface DraftItem {
  id: string;
  kind: DraftItemKind;
  text: string;
  /** For an artifact: a repo-relative path, an https URL, asset:<this project>/<key>, or this Project's prop_/plan_/task_ id. */
  ref?: string;
  /** The exact revision of what ref points at (a commit, a content hash). */
  refRevision?: string;
  /**
   * Where it was said: msg:<id>, one message of this Project's conversation.
   * A pointer only; the words stay in the private conversation, and "Why"
   * reads that one exchange on demand, permission-checked.
   */
  source?: string;
  by: DraftAuthor;
  createdRevision: number;
  /** The last revision that changed this item. */
  revision: number;
  /** The revision that last changed each field. */
  fieldRevisions: Partial<Record<DraftField, number>>;
  lastBy: DraftAuthor;
  removed?: { revision: number; by: DraftAuthor };
  conflicts?: DraftConflict[];
  /** A passing idea's related ideas still on the shelf, by id (both ends of each recorded link). */
  related?: string[];
}

/** One stored change: the ops of one request, exactly as sent, so the fold replays it. */
export interface DraftChange {
  revision: number;
  requestId: string;
  baseRevision: number;
  by: DraftAuthor;
  at: string;
  ops: DraftOp[];
}

export type DraftOutcome = "applied" | "merged" | "unchanged" | "not-persisted";

/** What one submit did. Typed, like an Agent Ask preview receipt. */
export interface DraftReceipt {
  kind: "draft-receipt";
  project: string;
  requestId: string;
  /** applied: written on the head; merged: written over newer changes, see conflicts; unchanged: nothing to change (coalesced); not-persisted: a private turn. */
  outcome: DraftOutcome;
  /** True when this is a replay of a request already recorded. */
  replayed: boolean;
  baseRevision: number;
  /** The revision this request made, or null when it made none. */
  revision: number | null;
  /** The head after this request. */
  headRevision: number;
  /** Per op, the item it named (the new id for an add); null for a title op. */
  itemIds: (string | null)[];
  /** Values this request sent that were preserved beside a newer one instead of replacing it. */
  conflicts: Array<{ itemId: string | null; field: DraftField | "title"; kept: string; preserved: string }>;
  fingerprint: string;
  /** draft: whether the Design changed (a new revision). */
  writes: { draft: boolean; plans: false; tasks: false; cards: false; governedDocuments: false };
  nonActions: string[];
}

const NON_ACTIONS = [
  "Nothing was approved, started or launched.",
  "No Plan, task, card or governed document was created or changed.",
  "Capture grants no approval or execution authority."
];

export interface DraftSubmitInput {
  requestId: string;
  /** The head revision the author last saw. */
  baseRevision: number;
  by: DraftAuthor;
  ops: DraftOp[];
  /** A private turn: checked and answered, never stored. */
  private?: boolean;
}

export interface DraftView {
  kind: "draft-context";
  project: string;
  consent: Record<DraftScope, DraftConsentEntry["state"] | null>;
  /** The operator's surface tried to keep something before consent was given: the app asks once. Holds no content. */
  asked: boolean;
  revision: number;
  /** When the head revision was durably written (null before the first): what visible update latency is measured from. */
  at: string | null;
  design: { id: string; title: string; items: DraftItem[]; removedCount: number; droppedIdeas?: Array<{ id: string; text: string }> };
  /** The linked draft Plan: present once the Design has a step. Always a draft; capture can't approve or start it. */
  plan: { id: string; designId: string; status: "draft"; steps: Array<{ id: string; text: string; ref?: string }> } | null;
  /** With `since`: every change after it, oldest first, for an author that missed updates. */
  changes?: DraftChange[];
  authority: { approves: false; starts: false; writesPlans: false; writesGovernedDocuments: false };
}

export type DraftRefusalCode = "unknown-project" | "ambiguous-project" | "no-consent" | "excluded" | "request-reused" | "stale" | "invalid";

/** A refused draft operation. Nothing was written. */
export class DraftRefusal extends Error {
  constructor(readonly code: DraftRefusalCode, message: string) {
    super(message);
    this.name = "DraftRefusal";
  }
}

interface DraftFile {
  schema: typeof DRAFT_SCHEMA;
  project: string;
  consent: Partial<Record<DraftScope, DraftConsentEntry>>;
  /** When a save on the operator's surface first met no consent; the ask is shown once from then. No content is kept. */
  asked?: string;
  changes: DraftChange[];
  /** requestId → its fingerprint and the receipt it got, for replay. */
  receipts: Record<string, DraftReceipt>;
}

const MAX_OPS = 25;
const MAX_TEXT = 600;
const MAX_REF = 300;
const MAX_REF_REVISION = 80;
const MAX_NAME = 60;
const MAX_LIVE_ITEMS = 200;
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const ITEM_ID = /^itm_[0-9a-f]{12}$/;
/** A conversation message of this Project: msg:<message id>. */
export const DRAFT_SOURCE = /^msg:[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

// ---- resolving the Project ----

export interface ResolvedDraftProject {
  slug: string;
  repoPath: string;
  /** How it was found: the slug given, or the folder (a checkout or a worktree of the Project's repository). */
  via: "slug" | "folder";
}

function realOrNull(p: string): string | null {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
}

/**
 * The top of the main checkout for a folder: walks up to the nearest .git;
 * a worktree's .git file points (gitdir, then commondir) at the main
 * repository's .git, whose parent is the top. Reads files only; runs no git.
 */
export function mainCheckoutOf(folder: string): string | null {
  let dir = realOrNull(folder);
  while (dir) {
    const dotGit = path.join(dir, ".git");
    if (existsSync(dotGit)) {
      if (statSync(dotGit).isDirectory()) return dir;
      const pointer = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf8"));
      if (!pointer) return null;
      const gitdir = path.resolve(dir, pointer[1].trim());
      const commondirFile = path.join(gitdir, "commondir");
      const common = existsSync(commondirFile) ? path.resolve(gitdir, readFileSync(commondirFile, "utf8").trim()) : gitdir;
      const real = realOrNull(common);
      return real && path.basename(real) === ".git" ? path.dirname(real) : null;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

/**
 * The registered Project a slug or a folder names, or a refusal. A folder
 * resolves through its main checkout (so a worktree names its Project); a
 * folder outside any git checkout resolves to the deepest registered
 * repository that holds it. No match is unknown; two matches, or a slug and a
 * folder that disagree, are ambiguous.
 */
export function resolveDraftProject(store: Pick<LoopStore, "listProjectSlugs" | "readProject">, input: { project?: string | null; cwd?: string | null }): ResolvedDraftProject {
  const projects = store.listProjectSlugs().map((slug) => store.readProject(slug)).filter((p): p is LoopProject => p !== null);
  let bySlug: LoopProject | null = null;
  if (input.project) {
    bySlug = projects.find((p) => p.slug === input.project) ?? null;
    if (!bySlug) throw new DraftRefusal("unknown-project", `No registered Project "${input.project}".`);
  }
  let byFolder: LoopProject | null = null;
  if (input.cwd) {
    const main = mainCheckoutOf(input.cwd);
    const cwd = realOrNull(input.cwd);
    if (!cwd) throw new DraftRefusal("unknown-project", `No folder ${input.cwd}.`);
    const withRoots = projects.map((p) => ({ p, root: realOrNull(p.repoPath) })).filter((x): x is { p: LoopProject; root: string } => x.root !== null);
    let matches: LoopProject[];
    if (main) {
      matches = withRoots.filter((x) => x.root === main).map((x) => x.p);
    } else {
      const holding = withRoots.filter((x) => cwd === x.root || cwd.startsWith(x.root + path.sep));
      const deepest = Math.max(-1, ...holding.map((x) => x.root.length));
      matches = holding.filter((x) => x.root.length === deepest).map((x) => x.p);
    }
    if (matches.length === 0) throw new DraftRefusal("unknown-project", `${input.cwd} is not in a registered Project's repository or worktree.`);
    if (matches.length > 1) throw new DraftRefusal("ambiguous-project", `${input.cwd} belongs to more than one registered Project (${matches.map((p) => p.slug).join(", ")}); name one with --project.`);
    byFolder = matches[0];
  }
  if (bySlug && byFolder && bySlug.slug !== byFolder.slug) {
    throw new DraftRefusal("ambiguous-project", `--project ${bySlug.slug} does not match this folder's Project, ${byFolder.slug}.`);
  }
  const found = bySlug ?? byFolder;
  if (!found) throw new DraftRefusal("unknown-project", "Name a Project, or run this in a registered Project's repository or worktree.");
  return { slug: found.slug, repoPath: found.repoPath, via: bySlug ? "slug" : "folder" };
}

// ---- the fold ----

interface DraftState {
  revision: number;
  title: string;
  titleRevision: number;
  titleConflicts: DraftConflict[];
  items: Map<string, DraftItem>;
  /** Recorded links between passing ideas, both directions. */
  links: Map<string, Set<string>>;
}

interface ApplyResult {
  itemIds: (string | null)[];
  conflicts: DraftReceipt["conflicts"];
  changed: boolean;
}

function emptyState(): DraftState {
  return { revision: 0, title: "", titleRevision: 0, titleConflicts: [], items: new Map(), links: new Map() };
}

function ideaTerms(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);
}

/**
 * The live ideas on a shelf that share at least two words of four or more
 * letters with `text`, most shared first, at most three. A fixed rule; no model.
 */
export function relatedIdeaIds(text: string, shelf: Iterable<Pick<DraftItem, "id" | "kind" | "text" | "removed">>): string[] {
  const words = ideaTerms(text);
  return [...shelf]
    .filter((other) => other.kind === "idea" && !other.removed)
    .map((other) => ({ id: other.id, shared: [...ideaTerms(other.text)].filter((word) => words.has(word)).length }))
    .filter(({ shared }) => shared >= 2)
    .sort((a, b) => b.shared - a.shared)
    .slice(0, 3)
    .map(({ id }) => id);
}

function link(state: DraftState, a: string, b: string): void {
  if (a === b) return;
  for (const [from, to] of [[a, b], [b, a]]) {
    let set = state.links.get(from);
    if (!set) state.links.set(from, (set = new Set()));
    set.add(to);
  }
}

export function itemIdFor(requestId: string, index: number): string {
  return `itm_${createHash("sha256").update(`${requestId}\u0000${index}`).digest("hex").slice(0, 12)}`;
}

function cloneState(state: DraftState): DraftState {
  return {
    ...state,
    titleConflicts: [...state.titleConflicts],
    items: new Map([...state.items].map(([id, item]) => [id, structuredClone(item)])),
    links: new Map([...state.links].map(([id, set]) => [id, new Set(set)]))
  };
}

/**
 * Applies one change at `revision` to the state. Throws a DraftRefusal for a
 * stale destructive write or an op that names no item; the caller applies on
 * a clone, so a refusal changes nothing. Stored changes were accepted against
 * exactly this state, so replaying them never throws.
 */
function applyChange(state: DraftState, change: Omit<DraftChange, "at">, isNewSubmit = false): ApplyResult {
  const { baseRevision: base, by, revision } = change;
  // Older changes may have cleared an unseen conflict. Replay those as recorded.
  const checkConflicts = (conflicts: DraftConflict[] | undefined, field: DraftConflict["field"]) => {
    if (isNewSubmit && conflicts?.some((c) => c.field === field && c.revision > base && c.revision < revision)) {
      throw new DraftRefusal("stale", `A newer proposal for ${field} arrived after revision ${base}. Review the draft before choosing again.`);
    }
  };
  const result: ApplyResult = { itemIds: [], conflicts: [], changed: false };
  change.ops.forEach((op, index) => {
    if (op.op === "title") {
      result.itemIds.push(null);
      if (op.text === state.title) return;
      if (state.titleRevision > base) {
        state.titleConflicts.push({ field: "title", value: op.text, by, revision });
        result.conflicts.push({ itemId: null, field: "title", kept: state.title, preserved: op.text });
      } else {
        checkConflicts(state.titleConflicts, "title");
        state.title = op.text;
        state.titleRevision = revision;
        state.titleConflicts = [];
      }
      result.changed = true;
      return;
    }
    if (op.op === "add") {
      const id = itemIdFor(change.requestId, index);
      result.itemIds.push(id);
      const item: DraftItem = { id, kind: op.kind, text: op.text, by, createdRevision: revision, revision, fieldRevisions: { text: revision }, lastBy: by };
      if (op.ref !== undefined) { item.ref = op.ref; item.fieldRevisions.ref = revision; }
      if (op.refRevision !== undefined) { item.refRevision = op.refRevision; item.fieldRevisions.refRevision = revision; }
      if (op.source !== undefined) item.source = op.source;
      if (op.kind === "idea") {
        // Recorded links name earlier ideas; an older add without them gets the same rule now.
        for (const other of op.related ?? relatedIdeaIds(op.text, state.items.values())) {
          if (state.items.get(other)?.kind === "idea") link(state, id, other);
        }
      }
      state.items.set(id, item);
      result.changed = true;
      return;
    }
    const item = state.items.get(op.id);
    result.itemIds.push(op.id);
    if (!item) throw new DraftRefusal("invalid", `No item ${op.id} in this draft.`);
    if (isNewSubmit && item.kind === "idea" && ((op.op !== "remove" && op.op !== "restore") || by.surface !== "operator")) {
      throw new DraftRefusal("invalid", "A passing idea stays in your original words. Only you can drop it or bring it back.");
    }
    if (op.op === "restore") {
      if (item.kind !== "idea") throw new DraftRefusal("invalid", `Item ${op.id} is not a passing idea; add it again instead.`);
      if (!item.removed) return;
      if (item.revision > base) throw new DraftRefusal("stale", `Item ${op.id} changed at revision ${item.revision}, after your base revision ${base}; read the draft again before bringing it back.`);
      delete item.removed;
      item.revision = revision;
      item.lastBy = by;
      result.changed = true;
      return;
    }
    if (op.op === "remove") {
      if (item.removed) return;
      if (item.revision > base) throw new DraftRefusal("stale", `Item ${op.id} changed at revision ${item.revision}, after your base revision ${base}; read the draft again before removing it.`);
      item.removed = { revision, by };
      item.revision = revision;
      item.lastBy = by;
      result.changed = true;
      return;
    }
    if (item.removed && item.removed.revision <= base) throw new DraftRefusal("invalid", `Item ${op.id} was removed at revision ${item.removed.revision}; add it again instead.`);
    for (const field of FIELDS) {
      const value = op[field];
      if (value === undefined) continue;
      if (value === item[field]) {
        // Restating what it holds settles the conflicts on that field this author had seen; otherwise no change.
        const seen = item.conflicts?.filter((c) => c.field === field && c.revision <= base) ?? [];
        if (seen.length === 0 || item.removed || (item.fieldRevisions[field] ?? 0) > base) continue;
        item.conflicts = item.conflicts!.filter((c) => !seen.includes(c));
        if (item.conflicts.length === 0) delete item.conflicts;
        item.revision = revision;
        item.lastBy = by;
        result.changed = true;
        continue;
      }
      const changedAt = item.removed ? item.removed.revision : item.fieldRevisions[field] ?? 0;
      if (changedAt > base) {
        // Someone else changed it (or removed the item) after this author looked: keep both.
        (item.conflicts ??= []).push({ field, value, by, revision });
        result.conflicts.push({ itemId: item.id, field, kept: item.removed ? "(removed)" : item[field] ?? "", preserved: value });
      } else {
        checkConflicts(item.conflicts, field);
        item[field] = value;
        item.fieldRevisions[field] = revision;
        if (item.conflicts) {
          item.conflicts = item.conflicts.filter((c) => c.field !== field);
          if (item.conflicts.length === 0) delete item.conflicts;
        }
      }
      item.revision = revision;
      item.lastBy = by;
      result.changed = true;
    }
  });
  return result;
}

function fold(changes: DraftChange[]): DraftState {
  const state = emptyState();
  for (const change of changes) {
    applyChange(state, change);
    state.revision = change.revision;
  }
  return state;
}

// ---- checking input ----

function cleanText(value: unknown, label: string, max: number): string {
  if (typeof value !== "string") throw new DraftRefusal("invalid", `${label} must be text.`);
  const text = redactSecrets(value.replace(/\r\n?/g, "\n").trim());
  if (!text) throw new DraftRefusal("invalid", `${label} is empty.`);
  if (text.length > max) throw new DraftRefusal("invalid", `${label} is at most ${max} characters.`);
  return text;
}

const STEP_REF = /^step:(\S+)$/;

/** A ref this Project may hold: never an absolute path, a parent path or another Project's asset or record. */
function checkRef(value: unknown, project: LoopProject): string {
  const ref = cleanText(value, "ref", MAX_REF);
  if (/^https?:\/\/[^\s]+$/i.test(ref)) return ref;
  const asset = /^asset:([a-z0-9][a-z0-9-]*)\/(\S+)$/.exec(ref);
  if (asset) {
    if (asset[1] !== project.slug) throw new DraftRefusal("invalid", `ref ${ref} names another Project's asset; a draft holds only its own Project's work.`);
    return ref;
  }
  const record = /^(prop|plan|task)_[0-9a-f]{6,}$/.exec(ref);
  if (record) {
    const known = record[1] === "prop" ? project.proposals : record[1] === "plan" ? project.plans : project.tasks;
    if (!known.some((x) => x.id === ref)) throw new DraftRefusal("invalid", `ref ${ref} is not a record of ${project.slug}.`);
    return ref;
  }
  // Whether the board has the step is checked once a replay has been ruled out (submit).
  if (STEP_REF.test(ref)) return ref;
  if (path.isAbsolute(ref) || ref.startsWith("~") || /^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.split(/[/\\]/).includes("..")) {
    throw new DraftRefusal("invalid", `ref ${ref} must be a repo-relative path, an https URL, asset:${project.slug}/<key>, step:<code> or a record id of this Project.`);
  }
  return ref;
}

function checkAuthor(value: unknown): DraftAuthor {
  const by = value as Partial<DraftAuthor> | null;
  if (!by || typeof by !== "object" || !DRAFT_SURFACES.includes(by.surface as DraftSurface)) {
    throw new DraftRefusal("invalid", `by.surface must be one of ${DRAFT_SURFACES.join(", ")}.`);
  }
  const author: DraftAuthor = { surface: by.surface as DraftSurface };
  if (by.name !== undefined) author.name = cleanText(by.name, "by.name", MAX_NAME);
  return author;
}

function checkOps(value: unknown, project: LoopProject, by: DraftAuthor): DraftOp[] {
  if (!Array.isArray(value) || value.length === 0) throw new DraftRefusal("invalid", "ops must be a non-empty list.");
  if (value.length > MAX_OPS) throw new DraftRefusal("invalid", `At most ${MAX_OPS} ops per request.`);
  return value.map((raw, index): DraftOp => {
    const op = raw as Record<string, unknown>;
    const at = `ops[${index}]`;
    if (!op || typeof op !== "object") throw new DraftRefusal("invalid", `${at} must be an object.`);
    const extras = (keys: string[]) => {
      const unknown = Object.keys(op).filter((k) => !keys.includes(k));
      if (unknown.length) throw new DraftRefusal("invalid", `${at} has unknown field ${unknown.join(", ")}. A draft can't approve, start or change a Plan.`);
    };
    const optional = (key: "ref" | "refRevision") => {
      if (op[key] === undefined) return {};
      return { [key]: key === "ref" ? checkRef(op[key], project) : cleanText(op[key], `${at}.refRevision`, MAX_REF_REVISION) };
    };
    switch (op.op) {
      case "add": {
        if (op.kind === "idea") {
          // ref: the step it was kept beside (its task, pull request or board step), so that step's working record finds it. The words stay verbatim.
          extras(["op", "kind", "text", "ref"]);
          if (by.surface !== "operator") throw new DraftRefusal("invalid", "Only the operator can keep a passing idea.");
          if (typeof op.text !== "string" || !op.text.trim() || op.text.length > MAX_TEXT) {
            throw new DraftRefusal("invalid", `Enter an idea of up to ${MAX_TEXT} characters.`);
          }
          if (redactSecrets(op.text) !== op.text) throw new DraftRefusal("invalid", "This looks like it contains a secret. Remove it before saving.");
          return { op: "add", kind: "idea", text: op.text, ...optional("ref") };
        }
        extras(["op", "kind", "text", "ref", "refRevision", "source"]);
        if (!DRAFT_ITEM_KINDS.includes(op.kind as DraftItemKind)) throw new DraftRefusal("invalid", `${at}.kind must be one of ${DRAFT_ITEM_KINDS.join(", ")}.`);
        if (op.kind === "artifact" && op.ref === undefined) throw new DraftRefusal("invalid", `${at}: an artifact needs a ref.`);
        if (op.source !== undefined && (typeof op.source !== "string" || !DRAFT_SOURCE.test(op.source))) throw new DraftRefusal("invalid", `${at}.source must be msg:<id>, a message of this Project's conversation.`);
        return { op: "add", kind: op.kind as DraftItemKind, text: cleanText(op.text, `${at}.text`, MAX_TEXT), ...optional("ref"), ...optional("refRevision"), ...(op.source === undefined ? {} : { source: op.source }) };
      }
      case "edit": {
        extras(["op", "id", "text", "ref", "refRevision"]);
        if (typeof op.id !== "string" || !ITEM_ID.test(op.id)) throw new DraftRefusal("invalid", `${at}.id must be an item id (itm_…).`);
        if (op.text === undefined && op.ref === undefined && op.refRevision === undefined) throw new DraftRefusal("invalid", `${at} changes nothing.`);
        return { op: "edit", id: op.id, ...(op.text === undefined ? {} : { text: cleanText(op.text, `${at}.text`, MAX_TEXT) }), ...optional("ref"), ...optional("refRevision") };
      }
      case "remove":
      case "restore":
        extras(["op", "id"]);
        if (typeof op.id !== "string" || !ITEM_ID.test(op.id)) throw new DraftRefusal("invalid", `${at}.id must be an item id (itm_…).`);
        return { op: op.op, id: op.id };
      case "title":
        extras(["op", "text"]);
        return { op: "title", text: cleanText(op.text, `${at}.text`, 200) };
      default:
        throw new DraftRefusal("invalid", `${at}.op must be add, edit, remove, restore or title. A draft can't approve, start or change a Plan.`);
    }
  });
}

function fingerprintOf(input: { baseRevision: number; by: DraftAuthor; ops: DraftOp[] }): string {
  return createHash("sha256").update(JSON.stringify({ baseRevision: input.baseRevision, by: input.by, ops: input.ops })).digest("hex");
}

function scopeOf(by: DraftAuthor): DraftScope {
  return by.surface === "operator" ? "operator" : "agents";
}

function designIdOf(slug: string): string {
  return `dsg_${createHash("sha256").update(`design\u0000${slug}`).digest("hex").slice(0, 10)}`;
}

// ---- the service ----

/**
 * The drafts of every registered Project, beside the loop's state. Reads
 * Projects (to resolve them and check refs) and never writes them.
 */
export class ProjectDrafts {
  constructor(
    private readonly store: Pick<LoopStore, "stateDir" | "listProjectSlugs" | "readProject">,
    private readonly clock: () => Date = () => new Date(),
    /** Whether the Project's Focus Board has this step; handed in, so capture reads no board itself. */
    private readonly hasStep: (slug: string, code: string) => boolean = () => false
  ) {}

  private file(slug: string): string {
    return path.join(this.store.stateDir, "drafts", `${assertSlug(slug)}.json`);
  }

  private read(slug: string): DraftFile {
    const file = this.file(slug);
    if (!existsSync(file)) return { schema: DRAFT_SCHEMA, project: slug, consent: {}, changes: [], receipts: {} };
    const stored = JSON.parse(readFileSync(file, "utf8")) as DraftFile;
    if (stored.schema !== DRAFT_SCHEMA || stored.project !== slug) throw new Error(`Draft file for "${slug}" is not a ${DRAFT_SCHEMA} file for that Project.`);
    return stored;
  }

  resolve(input: { project?: string | null; cwd?: string | null }): ResolvedDraftProject {
    return resolveDraftProject(this.store, input);
  }

  private project(slug: string): LoopProject {
    const project = this.store.readProject(slug);
    if (!project) throw new DraftRefusal("unknown-project", `No registered Project "${slug}".`);
    return project;
  }

  /** The operator turns capture on or off for one scope of one Project. Off excludes it: nothing new is kept. */
  setConsent(slug: string, scope: DraftScope, state: "on" | "off", via: string, first = false): DraftView {
    this.project(slug);
    if (!DRAFT_SCOPES.includes(scope)) throw new DraftRefusal("invalid", `scope must be ${DRAFT_SCOPES.join(" or ")}.`);
    if (state !== "on" && state !== "off") throw new DraftRefusal("invalid", "state must be on or off.");
    return withFileLock(this.file(slug), () => {
      const file = this.read(slug);
      if (first && file.consent[scope]) return this.viewOf(file, null);
      file.consent[scope] = { state, at: this.clock().toISOString(), via };
      writeJsonAtomic(this.file(slug), file);
      return this.viewOf(file, null);
    });
  }

  /**
   * A cheap token that changes whenever the Project's draft file is written
   * (a change, consent, the ask), for a live view to notice writes from any
   * process (the app, the coordinator, a coding agent's CLI) without reading
   * the file. One stat, no parse.
   */
  stamp(slug: string): string {
    const file = this.file(slug);
    try {
      const s = statSync(file);
      return `${s.mtimeMs}:${s.size}:${s.ino}`;
    } catch {
      return "none";
    }
  }

  /** The small shared context: the current Design, its draft Plan and, with `since`, every change after it. */
  context(slug: string, since: number | null = null): DraftView {
    this.project(slug);
    return this.viewOf(this.read(slug), since);
  }

  private viewOf(file: DraftFile, since: number | null): DraftView {
    const state = fold(file.changes);
    if (since !== null && (!Number.isInteger(since) || since < 0 || since > state.revision)) {
      throw new DraftRefusal("invalid", `since must be a revision from 0 to ${state.revision}.`);
    }
    const all = [...state.items.values()];
    const live = all.filter((item) => !item.removed);
    for (const item of live) {
      if (item.kind !== "idea") continue;
      const related = [...(state.links.get(item.id) ?? [])].filter((id) => state.items.get(id) && !state.items.get(id)!.removed);
      if (related.length) item.related = related;
    }
    const droppedIdeas = all.filter((item) => item.removed && item.kind === "idea").map(({ id, text }) => ({ id, text }));
    const steps = live.filter((item) => item.kind === "step");
    const designId = designIdOf(file.project);
    return {
      kind: "draft-context",
      project: file.project,
      consent: { operator: file.consent.operator?.state ?? null, agents: file.consent.agents?.state ?? null },
      asked: Boolean(file.asked),
      revision: state.revision,
      at: file.changes.at(-1)?.at ?? null,
      design: {
        id: designId,
        title: state.title,
        items: live,
        removedCount: all.length - live.length,
        ...(droppedIdeas.length ? { droppedIdeas } : {})
      },
      plan: steps.length === 0 ? null : {
        id: `dpl_${designId.slice(4)}`,
        designId,
        status: "draft",
        steps: steps.map((s) => ({ id: s.id, text: s.text, ...(s.ref ? { ref: s.ref } : {}) }))
      },
      ...(since === null ? {} : { changes: file.changes.filter((c) => c.revision > since) }),
      authority: { approves: false, starts: false, writesPlans: false, writesGovernedDocuments: false }
    };
  }

  /**
   * One author's change to the draft. Checks consent for the author's scope,
   * replays a recorded request, merges by the fixed rules and records one
   * revision. A private turn is checked and answered but never stored.
   */
  submit(slug: string, raw: DraftSubmitInput): DraftReceipt {
    const project = this.project(slug);
    const by = checkAuthor(raw?.by);
    if (typeof raw.requestId !== "string" || !REQUEST_ID.test(raw.requestId)) throw new DraftRefusal("invalid", "requestId must be 8 to 128 letters, digits, dots, dashes, colons or underscores.");
    if (!Number.isInteger(raw.baseRevision) || raw.baseRevision < 0) throw new DraftRefusal("invalid", "baseRevision must be a whole number of at least 0.");
    const ops = checkOps(raw.ops, project, by);
    const checkSteps = () => {
      for (const op of ops) {
        const step = "ref" in op && op.ref ? STEP_REF.exec(op.ref) : null;
        if (step && !this.hasStep(slug, step[1])) throw new DraftRefusal("invalid", `ref ${step[0]} is not a Focus Board step of ${slug}.`);
      }
    };
    const base = raw.baseRevision;
    const fingerprint = fingerprintOf({ baseRevision: base, by, ops });
    const receipt = (outcome: DraftOutcome, revision: number | null, head: number, applied: ApplyResult, wrote: boolean): DraftReceipt => ({
      kind: "draft-receipt", project: slug, requestId: raw.requestId, outcome, replayed: false, baseRevision: base, revision, headRevision: head,
      itemIds: applied.itemIds, conflicts: applied.conflicts, fingerprint,
      writes: { draft: wrote, plans: false, tasks: false, cards: false, governedDocuments: false },
      nonActions: outcome === "not-persisted" ? ["This private turn was not stored.", ...NON_ACTIONS] : NON_ACTIONS
    });
    if (raw.private === true) {
      checkSteps();
      // Read only to answer; nothing about the turn is written, not even its request id.
      const head = existsSync(this.file(slug)) ? fold(this.read(slug).changes).revision : 0;
      return receipt("not-persisted", null, head, { itemIds: ops.map(() => null), conflicts: [], changed: false }, false);
    }
    const scope = scopeOf(by);
    return withFileLock(this.file(slug), () => {
      const file = this.read(slug);
      const consent = file.consent[scope];
      if (!consent) {
        if (scope === "operator") {
          // The first meaningful save: the app asks once from now on. Only the time is kept, never what was sent.
          if (!file.asked) {
            file.asked = this.clock().toISOString();
            writeJsonAtomic(this.file(slug), file);
          }
          throw new DraftRefusal("no-consent", `Nothing was kept: the operator hasn't said whether ${slug} keeps a shared draft. The Operator app asks them once; nothing is stored until they answer Keep.`);
        }
        throw new DraftRefusal("no-consent", `Capture for coding agents in ${slug} is not turned on; the operator turns it on first (arcadia loop draft consent ${slug} agents on).`);
      }
      if (consent.state === "off") throw new DraftRefusal("excluded", `The operator turned capture off for ${scope === "operator" ? "the Operator app" : "coding agents"} in ${slug}; nothing is kept.`);
      const known = file.receipts[raw.requestId];
      if (known) {
        if (known.fingerprint !== fingerprint) throw new DraftRefusal("request-reused", `Request id ${raw.requestId} was already used with different content; use a new request id.`);
        return { ...known, replayed: true };
      }
      checkSteps();
      const state = fold(file.changes);
      if (base > state.revision) throw new DraftRefusal("stale", `baseRevision ${base} is ahead of the draft's head ${state.revision}; read the draft again.`);
      const revision = state.revision + 1;
      const next = cloneState(state);
      // Record which earlier ideas each new one is related to, so the links are kept by the host, not recomputed by a reader.
      const recorded = ops.map((op): DraftOp => op.op === "add" && op.kind === "idea" ? { ...op, related: relatedIdeaIds(op.text, state.items.values()) } : op);
      const applied = applyChange(next, { revision, requestId: raw.requestId, baseRevision: base, by, ops: recorded }, true);
      const liveCount = [...next.items.values()].filter((item) => !item.removed).length;
      if (liveCount > MAX_LIVE_ITEMS) throw new DraftRefusal("invalid", `A draft holds at most ${MAX_LIVE_ITEMS} items; remove some first.`);
      let result: DraftReceipt;
      if (!applied.changed) {
        // Coalesced: no revision. Only the receipt is kept, so a replay answers the same.
        result = receipt("unchanged", null, state.revision, applied, false);
      } else {
        file.changes.push({ revision, requestId: raw.requestId, baseRevision: base, by, at: this.clock().toISOString(), ops: recorded });
        result = receipt(applied.conflicts.length > 0 || base < state.revision ? "merged" : "applied", revision, revision, applied, true);
      }
      file.receipts[raw.requestId] = result;
      writeJsonAtomic(this.file(slug), file);
      return result;
    });
  }
}
