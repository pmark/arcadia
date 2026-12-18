/**
 * Declared visions: one per Project and one for the whole portfolio, each in
 * the operator's own words. Create, read and revise are independent per
 * scope; nothing here suggests, synthesizes or seeds a vision.
 *
 * - The operator declares. Only the operator's surface may declare or revise
 *   a vision; a coding agent can read but never write one, so no personal or
 *   commercial vision is assumed on their behalf.
 * - Existing consent. A Project's vision is kept only when the operator has
 *   turned on capture from the Operator app for that Project (the draft
 *   consent in drafts.ts). Not asked, or off, refuses visibly and keeps
 *   nothing. The portfolio has no Project; the operator's own declaration on
 *   their own surface is its consent.
 * - Explicitly shareable. A Project vision reaches the portfolio only when its
 *   capture consent is on and its current revision says `shareable: true`. A portfolio revision may cite
 *   only shareable Project visions; anything else is refused.
 * - Nothing is lost. Each scope is its own append-only file of revisions
 *   (text, author, source, time, base revision, what it corrects), under a
 *   file lock with atomic writes. A revise must name the head it read; a
 *   concurrent edit is refused as stale and changes nothing. A correction is
 *   a new revision; the original stays. A request id replays its receipt;
 *   reused with other content it is refused. A restart re-reads the files.
 * - No authority. Declaring a vision approves, starts or reprioritizes
 *   nothing.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { redactSecrets } from "../sessions/validationEvidence.js";
import { assertSlug, withFileLock, writeJsonAtomic, type LoopStore } from "./store.js";

export const VISION_SCHEMA = "arcadia-declared-vision-v1" as const;

export type VisionScope = { kind: "portfolio" } | { kind: "project"; slug: string };

/** Only the operator declares a vision; agents may read. */
export interface VisionAuthor { surface: "operator" | "claude" | "codex" | "opencode"; name?: string }

export interface VisionRevision {
  revision: number;
  requestId: string;
  baseRevision: number;
  text: string;
  /** Project visions only: whether the portfolio may show it. Never inferred; false unless said. */
  shareable?: boolean;
  /** Portfolio only: the shareable Project visions this revision draws on, as slug@revision. */
  cites?: string[];
  /** A correction of an earlier revision; that revision is kept unchanged. */
  corrects?: number;
  by: VisionAuthor;
  /** Where it was said: "operator-app", "cli" or msg:<id>. A pointer only, never conversation text. */
  source: string;
  at: string;
}

export interface VisionReceipt {
  kind: "vision-receipt";
  scope: VisionScope;
  requestId: string;
  outcome: "declared" | "revised" | "unchanged";
  replayed: boolean;
  revision: number | null;
  headRevision: number;
  fingerprint: string;
  writes: { vision: boolean; otherScopes: false; plans: false; tasks: false; priorities: false };
  nonActions: string[];
}

export interface VisionView {
  kind: "declared-vision";
  scope: VisionScope;
  declared: boolean;
  revision: number;
  current: VisionRevision | null;
  /** Every revision, oldest first: originals and corrections side by side. */
  revisions: VisionRevision[];
  /** Project scope: the operator's capture consent for that Project. */
  consent?: "on" | "off" | null;
  authority: { approves: false; starts: false; changesPriorities: false };
}

export interface PortfolioView extends VisionView {
  /** Project visions whose current revision is explicitly shareable. Nothing else from a Project appears. */
  contributions: Array<{ project: string; revision: number; text: string; by: VisionAuthor; at: string }>;
}

export type VisionRefusalCode = "unknown-project" | "not-operator" | "no-consent" | "excluded" | "already-declared" | "not-declared" | "stale" | "request-reused" | "not-shareable" | "invalid";

/** A refused vision write. Nothing was written. */
export class VisionRefusal extends Error {
  constructor(readonly code: VisionRefusalCode, message: string) {
    super(message);
    this.name = "VisionRefusal";
  }
}

interface VisionFile {
  schema: typeof VISION_SCHEMA;
  scope: VisionScope;
  revisions: VisionRevision[];
  receipts: Record<string, VisionReceipt>;
}

export interface VisionDeclareInput {
  requestId: string;
  text: string;
  by: VisionAuthor;
  source?: string;
  shareable?: boolean;
  cites?: string[];
}

export interface VisionReviseInput extends Partial<Omit<VisionDeclareInput, "requestId" | "by">> {
  requestId: string;
  by: VisionAuthor;
  /** The head revision the author read. */
  baseRevision: number;
  /** Marks this revision as a correction of that earlier revision. */
  corrects?: number;
}

const MAX_TEXT = 2000;
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const SOURCE = /^(operator-app|cli|msg:[A-Za-z0-9][A-Za-z0-9._:-]{0,127})$/;
const NON_ACTIONS = [
  "No Plan, task, card, priority or other vision was created or changed.",
  "A declared vision grants no approval or execution authority."
];

function scopeKey(scope: VisionScope): string {
  return scope.kind === "portfolio" ? "portfolio" : `project:${scope.slug}`;
}

/** Project and portfolio visions, beside the loop's state. Reads Projects and draft consent; never writes them. */
export class DeclaredVisions {
  constructor(
    private readonly store: Pick<LoopStore, "stateDir" | "listProjectSlugs" | "readProject">,
    /** The operator's capture consent for a Project (drafts.ts), the existing consent control. */
    private readonly consentOf: (slug: string) => "on" | "off" | null,
    private readonly clock: () => Date = () => new Date()
  ) {}

  private checkScope(scope: VisionScope): VisionScope {
    if (scope?.kind === "portfolio") return { kind: "portfolio" };
    if (scope?.kind !== "project") throw new VisionRefusal("invalid", "scope is the portfolio or one Project.");
    const slug = assertSlug(scope.slug);
    if (!this.store.readProject(slug)) throw new VisionRefusal("unknown-project", `No registered Project "${slug}".`);
    return { kind: "project", slug };
  }

  private file(scope: VisionScope): string {
    return scope.kind === "portfolio"
      ? path.join(this.store.stateDir, "visions", "portfolio.json")
      : path.join(this.store.stateDir, "visions", "projects", `${assertSlug(scope.slug)}.json`);
  }

  private read(scope: VisionScope): VisionFile {
    const file = this.file(scope);
    if (!existsSync(file)) return { schema: VISION_SCHEMA, scope, revisions: [], receipts: {} };
    const stored = JSON.parse(readFileSync(file, "utf8")) as VisionFile;
    if (stored.schema !== VISION_SCHEMA || scopeKey(stored.scope) !== scopeKey(scope)) throw new Error(`${file} is not a ${VISION_SCHEMA} file for ${scopeKey(scope)}.`);
    return stored;
  }

  private viewOf(file: VisionFile): VisionView {
    const current = file.revisions.at(-1) ?? null;
    return {
      kind: "declared-vision",
      scope: file.scope,
      declared: current !== null,
      revision: current?.revision ?? 0,
      current,
      revisions: file.revisions,
      ...(file.scope.kind === "project" ? { consent: this.consentOf(file.scope.slug) } : {}),
      authority: { approves: false, starts: false, changesPriorities: false }
    };
  }

  /** One scope's vision: undeclared is an empty view, never a default. */
  view(scope: VisionScope): VisionView {
    return this.viewOf(this.read(this.checkScope(scope)));
  }

  private sharedVision(slug: string): VisionRevision | undefined {
    if (this.consentOf(slug) !== "on") return undefined;
    const current = this.read({ kind: "project", slug }).revisions.at(-1);
    return current?.shareable === true ? current : undefined;
  }

  /** The portfolio's own declaration, with only the explicitly shareable Project visions beside it. */
  portfolio(): PortfolioView {
    const own = this.viewOf(this.read({ kind: "portfolio" }));
    const contributions = this.store.listProjectSlugs().flatMap((slug) => {
      if (!this.store.readProject(slug)) return [];
      const current = this.sharedVision(slug);
      return current ? [{ project: slug, revision: current.revision, text: current.text, by: current.by, at: current.at }] : [];
    });
    return { ...own, contributions };
  }

  declare(scope: VisionScope, input: VisionDeclareInput): VisionReceipt {
    return this.write(scope, input, null);
  }

  revise(scope: VisionScope, input: VisionReviseInput): VisionReceipt {
    if (!Number.isInteger(input.baseRevision) || input.baseRevision < 1) throw new VisionRefusal("invalid", "baseRevision must be the revision you read (1 or more).");
    return this.write(scope, input, input.baseRevision);
  }

  private write(rawScope: VisionScope, input: Omit<VisionDeclareInput, "text"> & { text?: string; corrects?: number }, base: number | null): VisionReceipt {
    const scope = this.checkScope(rawScope);
    if (input?.by?.surface !== "operator") throw new VisionRefusal("not-operator", "Only the operator declares or revises a vision; coding agents may read it.");
    if (typeof input.requestId !== "string" || !REQUEST_ID.test(input.requestId)) throw new VisionRefusal("invalid", "requestId must be 8 to 128 letters, digits, dots, dashes, colons or underscores.");
    const source = input.source ?? "cli";
    if (!SOURCE.test(source)) throw new VisionRefusal("invalid", "source is operator-app, cli or msg:<id>.");
    if (scope.kind === "portfolio" && input.shareable !== undefined) throw new VisionRefusal("invalid", "shareable applies to a Project vision.");
    if (scope.kind === "project" && input.cites !== undefined) throw new VisionRefusal("invalid", "cites applies to the portfolio vision.");
    if (scope.kind === "project") {
      const consent = this.consentOf(scope.slug);
      if (consent === null) throw new VisionRefusal("no-consent", `Nothing was kept: the operator hasn't turned on capture for ${scope.slug} (arcadia loop draft consent ${scope.slug} operator on, or the Operator app).`);
      if (consent === "off") throw new VisionRefusal("excluded", `The operator turned capture off for ${scope.slug}; nothing is kept.`);
    }
    const text = input.text === undefined ? undefined : cleanText(input.text);
    if (base === null && text === undefined) throw new VisionRefusal("invalid", "A vision needs text.");
    const by: VisionAuthor = { surface: "operator", ...(input.by.name ? { name: cleanText(input.by.name).slice(0, 60) } : {}) };
    const request = { base, text, shareable: input.shareable, cites: input.cites, corrects: input.corrects, by, source };
    const fingerprint = createHash("sha256").update(JSON.stringify(request)).digest("hex");
    return withFileLock(this.file(scope), () => {
      const file = this.read(scope);
      const known = file.receipts[input.requestId];
      if (known) {
        if (known.fingerprint !== fingerprint) throw new VisionRefusal("request-reused", `Request id ${input.requestId} was already used with different content; use a new request id.`);
        return { ...known, replayed: true };
      }
      const head = file.revisions.at(-1) ?? null;
      if (base === null && head) throw new VisionRefusal("already-declared", `${scopeKey(scope)} already has a vision (revision ${head.revision}); revise it instead.`);
      if (base !== null && !head) throw new VisionRefusal("not-declared", `${scopeKey(scope)} has no vision yet; declare one first.`);
      if (base !== null && head && base !== head.revision) throw new VisionRefusal("stale", `${scopeKey(scope)} changed to revision ${head.revision} after your revision ${base}; read it again. Nothing was changed.`);
      if (input.corrects !== undefined && !file.revisions.some((r) => r.revision === input.corrects)) throw new VisionRefusal("invalid", `There is no revision ${input.corrects} to correct.`);
      const cites = input.cites === undefined ? head?.cites : this.checkCites(input.cites);
      if (input.cites === undefined && cites?.length) {
        // Recheck permission without moving inherited citations to newer revisions.
        this.checkCites(cites.map((ref) => ref.split("@")[0]));
      }
      const shareable = scope.kind === "project" ? (input.shareable ?? head?.shareable ?? false) : undefined;
      const nextText = text ?? head!.text;
      const unchanged = head !== null && nextText === head.text && shareable === head.shareable && JSON.stringify(cites ?? null) === JSON.stringify(head.cites ?? null) && input.corrects === undefined;
      const receipt = (outcome: VisionReceipt["outcome"], revision: number | null, headRevision: number): VisionReceipt => ({
        kind: "vision-receipt", scope, requestId: input.requestId, outcome, replayed: false, revision, headRevision, fingerprint,
        writes: { vision: revision !== null, otherScopes: false, plans: false, tasks: false, priorities: false },
        nonActions: NON_ACTIONS
      });
      let result: VisionReceipt;
      if (unchanged) {
        result = receipt("unchanged", null, head.revision);
      } else {
        const revision = (head?.revision ?? 0) + 1;
        file.revisions.push({
          revision, requestId: input.requestId, baseRevision: head?.revision ?? 0, text: nextText,
          ...(shareable === undefined ? {} : { shareable }),
          ...(cites === undefined ? {} : { cites }),
          ...(input.corrects === undefined ? {} : { corrects: input.corrects }),
          by, source, at: this.clock().toISOString()
        });
        result = receipt(head ? "revised" : "declared", revision, revision);
      }
      file.receipts[input.requestId] = result;
      writeJsonAtomic(this.file(scope), file);
      return result;
    });
  }

  /** Each cited Project vision must exist and be explicitly shareable now. */
  private checkCites(cites: unknown): string[] {
    if (!Array.isArray(cites)) throw new VisionRefusal("invalid", "cites is a list of Project slugs.");
    return cites.map((raw) => {
      const slug = typeof raw === "string" ? raw : "";
      if (!this.store.readProject(slug)) throw new VisionRefusal("unknown-project", `No registered Project "${slug}".`);
      const current = this.sharedVision(slug);
      if (!current) throw new VisionRefusal("not-shareable", `${slug} has no shareable vision with active capture consent. Remove it from the citations.`);
      return `${slug}@${current.revision}`;
    });
  }
}

function cleanText(value: unknown): string {
  if (typeof value !== "string") throw new VisionRefusal("invalid", "text must be text.");
  const text = redactSecrets(value.replace(/\r\n?/g, "\n").trim());
  if (!text) throw new VisionRefusal("invalid", "text is empty.");
  if (text.length > MAX_TEXT) throw new VisionRefusal("invalid", `text is at most ${MAX_TEXT} characters.`);
  return text;
}
