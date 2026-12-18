/**
 * Existing Plan approval cards (governedActivation.ts) told as plain lines, so
 * Rowan's turns and Clara's TLDR know about the card on Focus and why it can or
 * can't be pressed. Read-only.
 */
import type { ActivationCard, ActivationProblem } from "../src/contract/governedActivation.ts";

export interface ApprovalsRead {
  items: ActivationCard[];
  problems: ActivationProblem[];
  /** Why Approve is off on this host for everyone (e.g. no operator login), or null. */
  setup: string | null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Whether a card belongs to this Project room. Arcadia's own room (self) hears every card. */
export function approvalFor(item: { project: string }, project: { slug: string; title: string }, self = false): boolean {
  return self || [project.slug, project.title].some((name) => norm(name) === norm(item.project));
}

/** Lines for one Project: what waits on the operator, what is stuck, and (for the TLDR's done list, never every turn) what went through. */
export function approvalLines(read: ApprovalsRead | null | undefined, project: { slug: string; title: string }, self = false): { needs: string[]; stuck: string[]; done: string[] } {
  const needs: string[] = [];
  const stuck: string[] = [];
  const done: string[] = [];
  if (!read) return { needs, stuck, done };
  for (const item of read.items) {
    if (!approvalFor(item, project, self)) continue;
    const r = item.receipt;
    if (r?.status === "succeeded") {
      done.push(`Plan approval "${item.title}" went through (${r.message.trim()})${r.next.trim() ? ` Next step from its receipt: ${r.next.trim()}` : ""}`);
    } else if (r?.status === "running" && !r.stale) {
      continue;
    } else if (r && r.status !== "running") {
      stuck.push(`Plan approval "${item.title}" didn't go through: ${r.reason}: ${r.message.trim()} ${r.next.trim()} It can be approved again from Focus once that is fixed.`.replace(/\s+/g, " ").trim());
    } else {
      const off = read.setup ? ` Approve is off on this host: ${read.setup}` : " Approve it on the Focus Board, from the app's Tailscale address.";
      needs.push(`Plan approval waiting on the operator: "${item.title}" (Project ${item.project}, Plan ${item.plan}).${r?.stale ? " Its last run stopped before finishing, so it can be approved again." : ""}${off} (The operator may have set it aside on Focus with Not now; that is kept in their browser only.)`);
    }
  }
  if (self) for (const p of read.problems) stuck.push(`A Plan approval card file (${p.id}) can't be shown: ${p.message}`);
  return { needs, stuck, done };
}
