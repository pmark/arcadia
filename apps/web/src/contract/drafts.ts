/**
 * A Project's shared draft (src/loop/drafts.ts) over HTTP: the same Design,
 * draft Plan and typed receipts the CLI's `arcadia loop draft` gives coding
 * agents. The app writes as the operator's surface only. Nothing here
 * approves, starts or launches anything.
 *
 *   GET  /drafts?project=<slug>[&since=<revision>]   the DraftView
 *   POST /drafts/submit   { project, requestId, baseRevision, ops, name?, private? }   a DraftReceipt
 *   POST /drafts/consent  { project, scope: "operator" | "agents", state: "on" | "off" }   the DraftView
 *   GET  /drafts/stream?project=<slug>   server-sent events: `draft`, the whole DraftView, id = its revision
 *   GET  /drafts/why?project=<slug>&item=<itm_…>   a DraftWhy: the one exchange an item came from
 */
import type { DraftAuthor, DraftItem, DraftItemKind, DraftOp, DraftReceipt, DraftScope, DraftSubmitInput, DraftView } from "../../../../src/loop/drafts.ts";

export type { DraftAuthor, DraftItem, DraftItemKind, DraftOp, DraftReceipt, DraftScope, DraftView };

export const DRAFTS_PATH = "/drafts";
export const DRAFTS_SUBMIT_PATH = "/drafts/submit";
export const DRAFTS_CONSENT_PATH = "/drafts/consent";
export const DRAFTS_STREAM_PATH = "/drafts/stream";
export const DRAFTS_WHY_PATH = "/drafts/why";

/** One line of the exchange an item came from. */
export interface DraftWhyLine {
  messageId: string;
  at: string;
  /** "operator", a persona id, or "system". */
  from: string;
  text: string;
}

/**
 * Why an item is in the draft. Intent is the operator's own words; context is
 * what someone else said around them (never the operator's intent); evidence
 * is the item's ref. A source that can't be reached says so.
 */
export interface DraftWhy {
  kind: "draft-why";
  project: string;
  itemId: string;
  by: DraftAuthor;
  intent: DraftWhyLine | null;
  context: DraftWhyLine[];
  evidence: { ref: string; refRevision?: string } | null;
  source: { state: "available"; messageId: string } | { state: "none" | "inaccessible"; reason: string };
}

/**
 * Whether the draft Plan looks ready to review, from the draft alone (no
 * model): a title, at least one step, and no conflict left to settle. Quiet
 * information; it starts nothing.
 */
export function draftReadiness(view: Pick<DraftView, "design" | "plan">): { ready: boolean; steps: number; conflicts: number; missing: string[] } {
  const conflicts = view.design.items.reduce((n, i) => n + (i.conflicts?.length ?? 0), 0);
  const steps = view.plan?.steps.length ?? 0;
  const missing: string[] = [];
  if (!view.design.title) missing.push("a title");
  if (steps === 0) missing.push("a step");
  if (conflicts > 0) missing.push(conflicts === 1 ? "one conflict settled" : `${conflicts} conflicts settled`);
  return { ready: missing.length === 0, steps, conflicts, missing };
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

export interface DraftSubmitBody {
  project: string;
  input: DraftSubmitInput;
}

/** The body of POST /drafts/submit, or why not. The author is always the operator's surface here. */
export function checkDraftSubmit(body: unknown): DraftSubmitBody | string {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== "object") return "Send a JSON object";
  if (typeof b.project !== "string" || !SLUG.test(b.project)) return "project must be a Project slug";
  if (typeof b.requestId !== "string") return "requestId is required";
  if (typeof b.baseRevision !== "number") return "baseRevision is required";
  if (!Array.isArray(b.ops)) return "ops must be a list";
  if (b.name !== undefined && typeof b.name !== "string") return "name must be text";
  return {
    project: b.project,
    input: {
      requestId: b.requestId,
      baseRevision: b.baseRevision,
      by: { surface: "operator", ...(typeof b.name === "string" ? { name: b.name } : {}) },
      ops: b.ops as DraftOp[],
      private: b.private === true
    }
  };
}

/** The body of POST /drafts/consent, or why not. */
export function checkDraftConsent(body: unknown): { project: string; scope: DraftScope; state: "on" | "off"; first: boolean } | string {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== "object") return "Send a JSON object";
  if (typeof b.project !== "string" || !SLUG.test(b.project)) return "project must be a Project slug";
  if (b.scope !== "operator" && b.scope !== "agents") return "scope must be operator or agents";
  if (b.state !== "on" && b.state !== "off") return "state must be on or off";
  return { project: b.project, scope: b.scope, state: b.state, first: b.first === true };
}
