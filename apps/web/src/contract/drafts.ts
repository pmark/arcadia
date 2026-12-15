/**
 * A Project's shared draft (src/loop/drafts.ts) over HTTP: the same Design,
 * draft Plan and typed receipts the CLI's `arcadia loop draft` gives coding
 * agents. The app writes as the operator's surface only. Nothing here
 * approves, starts or launches anything.
 *
 *   GET  /drafts?project=<slug>[&since=<revision>]   the DraftView
 *   POST /drafts/submit   { project, requestId, baseRevision, ops, name?, private? }   a DraftReceipt
 *   POST /drafts/consent  { project, scope: "operator" | "agents", state: "on" | "off" }   the DraftView
 */
import type { DraftOp, DraftReceipt, DraftScope, DraftSubmitInput, DraftView } from "../../../../src/loop/drafts.ts";

export type { DraftReceipt, DraftView };

export const DRAFTS_PATH = "/drafts";
export const DRAFTS_SUBMIT_PATH = "/drafts/submit";
export const DRAFTS_CONSENT_PATH = "/drafts/consent";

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
export function checkDraftConsent(body: unknown): { project: string; scope: DraftScope; state: "on" | "off" } | string {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== "object") return "Send a JSON object";
  if (typeof b.project !== "string" || !SLUG.test(b.project)) return "project must be a Project slug";
  if (b.scope !== "operator" && b.scope !== "agents") return "scope must be operator or agents";
  if (b.state !== "on" && b.state !== "off") return "state must be on or off";
  return { project: b.project, scope: b.scope, state: b.state };
}
