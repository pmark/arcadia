import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { VisionRecovery } from "../ask/visionRecovery.js";
import { MomentClaims, type MomentClaimAnswer, type MomentClaimContext, type MomentClaimRequest } from "./milestoneMoments.js";
import { isVisionBoardProof } from "./model.js";
import { type LoopStore, withFileLock, writeJsonAtomic } from "./store.js";
import { GAP_OWNER, MILESTONE_MAP, portfolioTrace, suggestSynthesis, traceIntentions, verifiedLandmarks, type IntentionTrace, type MilestoneAchievement, type MilestoneEvidence, type VisionLedger } from "./visionTrace.js";
import type { DeclaredVisions } from "./visions.js";
import type { LoopTask } from "./types.js";

const intentionIds = new Set(Object.values(MILESTONE_MAP).flat());
export type VisionCheckpointKind = "planning" | "handoff" | "milestone-review" | "release-review";

const NEXT = {
  "missing-link": "Trace the intention to a delivering Plan step or record why it is deferred.",
  "missing-owner": "Find the responsible agent through the existing Plan.",
  "deferral-due": "Recheck the wake condition and record a resume or a supported deferral.",
  "invalid-trigger": "Check the deferral dependency and record a valid wake condition.",
  "regression-open": "Repeat the failed check and record current proof.",
  "stale-evidence": "Recheck the evidence against the current source.",
  "milestone-mismatch": "Reconcile the intention's milestone with the source.",
  "missing-intention": "Recover the missing intention from its source.",
  "unknown-intention": "Check the intention reference against its source.",
  "recovery-incomplete": "Recover the missing source before clearing existing follow-ups.",
  "unproven": "Done, not yet shown to help. Record that it landed and where it can be used, then what real use shows. Only the operator confirms or recognizes a benefit.",
  "did-not-help": "The operator said it didn't help. Find out why from the observation, without asking again, and plan a fix or a deferral.",
  "portfolio-link": "Recheck the portfolio link against authorized current evidence.",
  "portfolio-divergence": "Review the cited divergence with Rowan at the normal briefing."
} as const;

type Cause = keyof typeof NEXT;
export interface VisionFollowUp {
  key: string;
  cause: Cause;
  intention?: string;
  /** Unproven work only: one row covers the milestone's built intentions. */
  milestone?: string;
  project: string;
  owner: string;
  task?: string;
  next: string;
}

interface Candidate extends VisionFollowUp { version: string }
interface OpenFollowUp extends Candidate { occurrence: number; briefed: boolean }
interface CheckpointState { sequence: number; open: OpenFollowUp[] }
interface MilestoneEvent { id: string; achievement: MilestoneAchievement }
interface MilestoneHistory {
  baselineAt: number;
  observed: Record<string, { current: string | null; latestAt: number; revisions: string[] }>;
  events: MilestoneEvent[];
}
const fingerprint = (...value: unknown[]) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const publicRow = ({ key, cause, intention, milestone, project, owner, task, next }: Candidate): VisionFollowUp =>
  ({ key, cause, ...(intention ? { intention } : {}), ...(milestone ? { milestone } : {}), project, owner, ...(task ? { task } : {}), next });

function milestoneRecapLines(
  current: Array<MilestoneAchievement & { eventId?: string }>, events: MilestoneEvent[], since: string
): string[] {
  return events.filter(({ id, achievement }) => Date.parse(achievement.at) > Date.parse(since)
    && current.some((item) => item.eventId === id)).map(({ achievement }) =>
    `Arcadia ${achievement.milestone} · Milestone verified on ${achievement.at.slice(0, 10)} UTC.`);
}

/** The M0.2 projections plus a durable, content-free routing index. */
export class VisionCheckpoints {
  constructor(private readonly store: LoopStore, private readonly visions: DeclaredVisions,
    private readonly ledger: VisionLedger, private readonly projectSlug: string, private readonly recover: () => VisionRecovery | undefined,
    private readonly now: () => Date) {}

  private get file(): string { return path.join(this.store.stateDir, "visions", "follow-ups.json"); }

  private read(): CheckpointState {
    if (!existsSync(this.file)) return { sequence: 0, open: [] };
    return JSON.parse(readFileSync(this.file, "utf8")) as CheckpointState;
  }

  hasLocalMilestone = (slug: string, id: string): boolean => {
    const project = this.store.readProject(slug);
    return !!project && (project.plans.some((plan) => plan.id === id) || project.tasks.some((task) => task.id === id && !task.withdrawn));
  };

  private current(prior: CheckpointState, recovery = this.recover(), room?: string) {
    const project = this.store.readProject(this.projectSlug);
    const entries = this.ledger.entries();
    const portfolio = this.visions.portfolio();
    const visible = new Set(portfolio.contributions.map((c) => c.project));
    if (room) visible.add(room);
    const trace = portfolioTrace(portfolio, [...visible], entries, this.hasLocalMilestone);
    const synthesis = suggestSynthesis(portfolio, trace, entries);
    const intentions = project && recovery?.project === this.projectSlug ? traceIntentions(recovery, project, entries, this.now()) : null;
    const rows = new Map<string, Candidate>();
    const add = (cause: Cause, slug: string, identity: string, version: unknown, intention?: string, task?: LoopTask) => {
      const key = fingerprint(slug, identity, cause);
      rows.set(key, { key, cause, project: slug, intention, owner: task?.persona || GAP_OWNER, task: task?.id,
        next: NEXT[cause], version: fingerprint(version, task?.id, task?.persona) });
    };
    for (const problem of intentions?.problems ?? []) {
      const intention = intentionIds.has(problem.ref) ? problem.ref : undefined;
      const item = intentions?.intentions.find((i) => i.id === intention);
      const task = project?.tasks.find((t) => !t.withdrawn && t.persona === problem.owner
        && item?.steps.some((s) => s.role === "delivers" && s.task === t.id && s.planStatus === "approved")
        && !["done", "skipped"].includes(t.status));
      const version = problem.code === "regression-open" ? item?.regression?.requestId
        : problem.code === "deferral-due" ? entries.filter((e) => e.kind === "deferral" && e.intention === intention).at(-1)?.requestId : null;
      add(problem.code, this.projectSlug, intention ?? problem.code, version, intention, task);
    }
    for (const item of intentions?.intentions ?? []) {
      if (item.next.kind === "step" && !item.next.persona?.trim()) add("missing-owner", this.projectSlug, item.id, null, item.id);
    }
    /** One row covers a milestone's finished intentions. A partial recovery may be missing a sibling: keep the row as it was. */
    const perMilestone = (cause: "unproven" | "did-not-help", covers: (next: Extract<IntentionTrace["next"], { kind: "proof" }>) => boolean) => {
      for (const milestone of Object.keys(MILESTONE_MAP)) {
        const items = (intentions?.intentions ?? []).flatMap(({ id, milestone: m, next, observation }) =>
          m === milestone && next.kind === "proof" && covers(next) ? [[id, next.stage, next.owner, ...(next.answer ? [next.answer, observation?.answer?.requestId] : [])]] : []);
        const key = fingerprint(this.projectSlug, milestone, cause);
        if (items.length === 0 || (recovery?.status !== "complete" && rows.has(key))) continue;
        rows.set(key, { key, cause, milestone, project: this.projectSlug, owner: GAP_OWNER, next: NEXT[cause], version: fingerprint(items) });
      }
    };
    if (project && recovery?.status !== "complete") {
      // Loss of source access supplies no proof that a previous exception cleared.
      for (const row of prior.open) {
        if (row.project === this.projectSlug && isIntentionCause(row.cause) && !rows.has(row.key)) rows.set(row.key, row);
      }
      if (!intentions && (portfolio.current || prior.open.length > 0)) add("recovery-incomplete", this.projectSlug, "recovery-incomplete", null);
    }
    perMilestone("did-not-help", (next) => next.answer === "did-not-help");
    for (const aspiration of trace.aspirations) {
      for (const slug of new Set(aspiration.contributions.map((link) => link.project))) {
        const links = aspiration.contributions.filter((link) => link.project === slug);
        const stale = links.filter((link) => link.stale);
        const current = links.filter((link) => !link.stale);
        const strains = current.filter((link) => link.stance === "strains");
        if (stale.length) add("portfolio-link", slug, aspiration.id, stale.map((link) => [link.requestId, link.currentRevision, link.staleReason]));
        if (strains.length && portfolio.current) {
          add("portfolio-divergence", slug, aspiration.id, [portfolio.revision, aspiration.text, current.map((l) => l.requestId)]);
        }
      }
    }
    // Last, so standing work never crowds an exception out of a brief.
    perMilestone("unproven", (next) => next.answer !== "did-not-help");
    return { rows: [...rows.values()], intentions, portfolio, trace, synthesis, recovery };
  }

  /** A board read always re-applies current sharing, even before another checkpoint. */
  view(recovery?: VisionRecovery, room?: string) {
    const { rows, ...view } = this.current(this.read(), recovery, room);
    return { ...view, followUps: rows.map(publicRow) };
  }

  /** Observe current proof and record recap events together, once per host across all clients. */
  private milestoneSnapshot() {
    const file = path.join(this.store.stateDir, "visions", "milestone-events.json");
    return withFileLock(file, () => {
      const recovery = this.recover();
      const project = this.store.readProject(this.projectSlug);
      if (recovery?.status !== "complete" || recovery.project !== this.projectSlug || !project) {
        // Source loss corrects the display but cannot establish a new baseline or a reopening.
        return { current: [], events: [] };
      }
      const prior = existsSync(file) ? readFileSync(file, "utf8") : null;
      const state: MilestoneHistory = prior ? JSON.parse(prior) as MilestoneHistory
        : { baselineAt: this.now().getTime(), observed: {}, events: [] };
      const previous = JSON.stringify(state);
      const proofs = verifiedLandmarks(traceIntentions(recovery, project, this.ledger.entries(), this.now()));
      const current = proofs.map((achievement) => {
        const { project, milestone, revision, at } = achievement;
        const id = fingerprint(project, milestone, revision);
        const when = Date.parse(at);
        const observed = state.observed[milestone] ?? { current: null, latestAt: state.baselineAt, revisions: [] };
        if (!observed.revisions.includes(revision)) {
          if (prior && observed.current === null && when >= observed.latestAt) state.events.push({ id, achievement });
          observed.revisions.push(revision);
          observed.latestAt = Math.max(observed.latestAt, when);
        }
        observed.current = revision;
        state.observed[milestone] = observed;
        return state.events.some((event) => event.id === id) ? { ...achievement, eventId: id } : achievement;
      }).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
      for (const [milestone, observed] of Object.entries(state.observed)) {
        if (!proofs.some((proof) => proof.milestone === milestone)) observed.current = null;
      }
      if (prior === null || previous !== JSON.stringify(state)) writeJsonAtomic(file, state, 0o600);
      return { current, events: state.events };
    });
  }

  milestoneEvidence(slug: string): MilestoneEvidence {
    if (slug === this.projectSlug) {
      try {
        const { current } = this.milestoneSnapshot();
        if (current.length) return { status: "verified", achievements: current };
      } catch {
        // The read must remain available if proof or the recap store cannot be read.
      }
    }
    return { status: "unknown" };
  }

  /**
   * REQ-11: one durable presentation claim per current win (milestoneMoments.ts).
   * Only wins that still hold and have a recap event can be claimed; any
   * failure to read proof or the ledger leaves the recap only.
   */
  claimMoment(request: MomentClaimRequest, context: MomentClaimContext): MomentClaimAnswer {
    if (request.project !== this.projectSlug) return { status: "recap-only", win: request.win, reason: "unknown" };
    let wins;
    try {
      const { current } = this.milestoneSnapshot();
      wins = current.flatMap((item) => "eventId" in item
        ? [{ id: item.eventId, project: item.project, milestone: item.milestone, at: item.at }] : []);
    } catch {
      return { status: "recap-only", win: request.win, reason: "storage" };
    }
    const file = path.join(this.store.stateDir, "visions", "milestone-moments.json");
    return new MomentClaims(file, this.now).claim(wins, request, context);
  }

  milestoneRecap(slug: string, since: string): string[] {
    if (slug !== this.projectSlug) return [];
    try {
      const { current, events } = this.milestoneSnapshot();
      return milestoneRecapLines(current, events, since);
    } catch {
      return [];
    }
  }

  judgmentLines(since = new Date(0).toISOString()): string[] {
    const wins: string[] = [];
    try {
      const { current, events } = this.milestoneSnapshot();
      wins.push(...milestoneRecapLines(current, events, since));
      const m0 = current.find((item) => item.milestone === "M0");
      if (m0 && !("eventId" in m0)) wins.push(`M0 · Nothing is lost. M0.6 proof passed on ${m0.at.slice(0, 10)} UTC.`);
    } catch {
      // A missing achievement snapshot doesn't affect other portfolio judgments.
    }
    try {
      const { synthesis } = this.view();
      if (!synthesis.declared.portfolioVision) return wins;
      const strains = new Set(synthesis.observed.filter((l) => !l.stale && l.stance === "strains").map((l) => l.requestId));
      return wins.concat(synthesis.suggested.filter((s) => s.status === "suggested"
        && (s.kind === "tension" || s.kind === "uncertainty")
        && s.citations.some((c) => c.link && strains.has(c.link)))
        .slice(0, 3).map((s) => `Portfolio judgment in Vision. ${s.text}`));
    } catch {
      return wins;
    }
  }

  /** A failed local read must not change the existing checkpoint's outcome. */
  observe(kind: VisionCheckpointKind, audience?: Parameters<VisionCheckpoints["run"]>[1]) {
    try { return this.run(kind, audience); } catch { return null; }
  }

  run(kind: VisionCheckpointKind, audience?: { kind: "coordinator" } | { kind: "worker"; project: string; task: string }) {
    return withFileLock(this.file, () => {
      const prior = this.read();
      const current = this.current(prior);
      const previous = new Map(prior.open.map((row) => [row.key, row]));
      let sequence = prior.sequence;
      const changed: OpenFollowUp[] = [];
      const open = current.rows.map((row): OpenFollowUp => {
        const before = previous.get(row.key);
        if (before?.version === row.version) return before;
        const updated = { ...row, occurrence: ++sequence, briefed: false };
        changed.push(updated);
        return updated;
      });
      const brief = open.filter((row) => audience?.kind === "coordinator" ? !row.briefed
        : audience?.kind === "worker" && current.recovery?.status === "complete"
          && row.project === audience.project && row.task === audience.task).slice(0, 6);
      const state = { sequence, open };
      if (JSON.stringify(state) !== JSON.stringify(prior)) writeJsonAtomic(this.file, state, 0o600);
      const workerProject = audience?.kind === "worker" && audience.project === this.projectSlug
        ? this.store.readProject(this.projectSlug) : null;
      const task = audience?.kind === "worker" ? workerProject?.tasks.find((item) => item.id === audience.task) : undefined;
      const plan = workerProject?.plans.find((item) => item.id === task?.planId);
      const freshProof = !!(workerProject && task && isVisionBoardProof(workerProject.slug, plan?.title, task));
      const context = audience && (audience.kind === "coordinator" || audience.project === this.projectSlug)
        && current.intentions ? visionLines(current.recovery, freshProof) : [];
      return { kind, changed: changed.map(publicRow), open: open.map(publicRow),
        lines: [...context, ...brief.map(followUpLine)], occurrences: brief.map((row) => row.occurrence) };
    });
  }

  /** A failed coordinator turn leaves its briefing available for the next turn. */
  acknowledge(occurrences: number[]): void {
    if (occurrences.length === 0) return;
    try {
      withFileLock(this.file, () => {
        const state = this.read();
        const unseen = state.open.filter((row) => !row.briefed && occurrences.includes(row.occurrence));
        if (unseen.length === 0) return;
        for (const row of unseen) row.briefed = true;
        writeJsonAtomic(this.file, state, 0o600);
      });
    } catch {
      // Keep the briefing eligible when its acknowledgment could not be written.
    }
  }
}

/** Stable context accompanies each handoff, independently of exception receipts. */
function visionLines(recovery: VisionRecovery | undefined, freshProof: boolean): string[] {
  if (recovery?.status !== "complete" || !recovery.vision) return [];
  const sources = Object.values(recovery.sources).map(({ requested, readFrom }) =>
    readFrom ? `${requested.requestId}${requested.requestId === readFrom.requestId ? "" : " → " + readFrom.requestId} (${readFrom.proposalId})` : requested.requestId);
  return [
    freshProof ? "Arcadia vision for comparison with clean Project recovery" : `Arcadia vision · ${recovery.vision.lessonId} v${recovery.vision.version}`,
    recovery.vision.text,
    ...(freshProof ? [
      "Resolve the source records from Project context. Report one structured check per approved criterion with its result and evidence.",
      ...recovery.landmarks.map(({ id, title }) => `${id} · ${title}`)
    ] : [`Source records · ${sources.join(" · ")}`]),
    ...recovery.intentions.map((i) => `${i.id} (${i.milestone}) ${i.name}`)
  ];
}

function isIntentionCause(cause: Cause): boolean {
  return cause !== "portfolio-link" && cause !== "portfolio-divergence";
}

function followUpLine(row: VisionFollowUp): string {
  // Briefs carry the next step only. Titles, quotes, evidence and reasons stay on the authorized board.
  return `Vision follow-up ${row.intention ?? row.milestone ?? row.project} (${row.cause}, ${row.owner}). ${row.next}`;
}
