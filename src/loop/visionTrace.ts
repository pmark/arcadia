/**
 * Vision trace (Plan "Arcadia Vision Board · Nothing is lost", M0.2): one
 * deterministic view that links each intention F01–F14 to its milestone,
 * rationale, owner, Plan steps, next authorized step or deferral, evidence
 * and proof, and links Projects to the operator's portfolio aspirations.
 *
 * - One evidence source. The view is derived on every read from the recovered
 *   Asks (src/ask/visionRecovery.ts), the Project's Plan steps (loop tasks
 *   that cite an F ID), the declared visions (visions.ts) and one append-only
 *   ledger of evidence, deferrals, reviews, dispositions, aspirations, links
 *   and operator choices. It is not a backlog: it never creates or orders work,
 *   and nothing is cached, so a revoked contribution disappears on the next read.
 * - Nothing invented. "Built" needs a done Plan step whose work landed; use
 *   needs an observation the operator confirmed; recognition is the
 *   operator's own entry. A pull request or commit alone can't show use.
 *   Evidence checked against an older source revision is shown as stale and
 *   counts for nothing.
 * - Wins are kept. A regression after a verified win reopens the intention
 *   with a responsible owner; the dated win stays in `wins`.
 * - The operator's words stay in control. Aspirations, links, stand-alone
 *   Projects, dispositions, confirmations, recognition and choices on
 *   suggestions are operator-only. Suggestions are derived text, kept apart
 *   from declarations and observed results, and change nothing until the
 *   operator adopts, edits or dismisses one. Even then no vision, goal,
 *   permission, Plan or priority changes.
 * - Authorized sources only. A Project reaches portfolio links, summaries and
 *   suggestions only while its capture consent is on and its vision is
 *   explicitly shareable (DeclaredVisions.portfolio). Revoked contributions
 *   are suppressed and counted, never quoted.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ARCADIA_VISION_SOURCES, type VisionRecovery } from "../ask/visionRecovery.js";
import { redactSecrets } from "../sessions/validationEvidence.js";
import { checksFor, reportedChecks } from "./closeout.js";
import { isVisionBoardProof, verifiedVisionProofAt } from "./model.js";
import { assertSlug, withFileLock, writeJsonAtomic } from "./store.js";
import type { LoopProject, LoopTask } from "./types.js";
import type { PortfolioView, VisionAuthor } from "./visions.js";

export const TRACE_SCHEMA = "arcadia-vision-trace-v1" as const;

/** The Plan's intended milestone for each intention (M0.2 criterion 2). */
export const MILESTONE_MAP: Readonly<Record<string, readonly string[]>> = {
  M1: ["F01", "F02", "F05"],
  M2: ["F07", "F08", "F12"],
  M3: ["F06", "F09", "F13"],
  M4: ["F03", "F04", "F14"],
  M5: ["F10", "F11"]
};
/** Rowan, the coordinator, owns every gap: an unlinked intention, a due deferral, an open regression with no step. */
export const GAP_OWNER = "rowan" as const;
export const STAGES = ["captured", "planned", "built", "reachable", "verified-in-use", "recognized"] as const;
export type Stage = typeof STAGES[number];

const F_ID = /^F\d{2}$/;
const F_REF = /\bF\d{2}\b/g;
const F_RANGE = /\bF\d{2}\s*[–—-]\s*F\d{2}\b/g;
const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
const ASPIRATION_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_TEXT = 1000;
/** A pull request, a commit or a bare commit hash: a code change, never proof of use. */
const CODE_REF = /(\/pull\/\d+|\/commit\/[0-9a-f]{7,40}|^[0-9a-f]{7,40}$)/i;

export type DeferralWake =
  | { kind: "date"; on: string }
  | { kind: "after-step"; task: string }
  | { kind: "after-intention"; intention: string };

/** "skipped" is no answer: it never counts as a yes or a no. */
export type BenefitAnswer = "helped" | "did-not-help" | "skipped";

/** What a caller records. `at`, `by` and the receipt are added by the ledger. */
export type LedgerInput =
  | { kind: "evidence"; intention: string; stage: "built" | "reachable" | "in-use" | "regression"; ref: string; sourceRevision: string; note?: string }
  | { kind: "confirm"; intention: string; observation: string }
  | { kind: "recognized"; intention: string; ref: string; sourceRevision: string; note?: string }
  /** The operator's answer to a milestone's optional "Did this help?", about the in-use observations it showed. */
  | { kind: "answer"; milestone: string; answer: BenefitAnswer; observations: string[] }
  | { kind: "deferral"; intention: string; reason: string; wake: DeferralWake; owner?: string }
  | { kind: "resume"; intention: string }
  | { kind: "review"; intentions: string[]; note?: string }
  | { kind: "disposition"; intention: string; disposition: "merged" | "replaced" | "rejected" | "retired"; into?: string; reason: string }
  | { kind: "aspiration"; aspiration: string; text: string }
  | { kind: "link"; project: string; aspiration: string; milestone: string; evidence: string; stance: "advances" | "strains" }
  | { kind: "unlink"; project: string; aspiration: string }
  | { kind: "standalone"; project: string; standalone: boolean; reason: string }
  | { kind: "choice"; suggestion: string; choice: "adopt" | "edit" | "dismiss"; text?: string };

export type LedgerEntry = LedgerInput & {
  requestId: string;
  by: VisionAuthor;
  at: string;
  /** Links only: the Project's shareable vision revision at link time (slug@revision). */
  sourceRevision?: string;
  /** Choices only: the Projects the suggestion cited when chosen, for later suppression. */
  projects?: string[];
};

const OPERATOR_ONLY = new Set<LedgerInput["kind"]>(["confirm", "recognized", "answer", "disposition", "aspiration", "link", "unlink", "standalone", "choice"]);

export interface LedgerReceipt {
  kind: "vision-ledger-receipt";
  requestId: string;
  entry: LedgerInput["kind"];
  replayed: boolean;
  fingerprint: string;
  /** Hash of the request as sent, so a retry replays before checks that depend on the current state. */
  requestFingerprint?: string;
  writes: { ledger: true; visions: false; plans: false; tasks: false; priorities: false; permissions: false };
}

/** The coding agents that may record evidence, deferrals and reviews from the CLI. */
export const LEDGER_AGENT_SURFACES = ["claude", "codex", "opencode"] as const;

/**
 * The CLI's author surface: no `--agent` is the operator (the caller then requires the
 * operator's own terminal); `--agent` must name a coding agent, never "operator".
 */
export function ledgerSurface(agent: string | undefined): VisionAuthor["surface"] {
  if (agent === undefined) return "operator";
  if (!(LEDGER_AGENT_SURFACES as readonly string[]).includes(agent)) throw new TraceRefusal("not-operator", `--agent is ${LEDGER_AGENT_SURFACES.join(", ")}; only the operator's own terminal records as the operator.`);
  return agent as VisionAuthor["surface"];
}

export class TraceRefusal extends Error {
  constructor(readonly code: "not-operator" | "invalid" | "request-reused" | "not-shareable" | "code-is-not-use" | "stale", message: string) {
    super(message);
    this.name = "TraceRefusal";
  }
}

interface LedgerFile { schema: typeof TRACE_SCHEMA; entries: LedgerEntry[]; receipts: Record<string, LedgerReceipt> }

/** What a done step alone can't show: that it landed, can be reached, was seen in use, and the operator found it helped. */
const PROOF_STAGES = ["built", "reachable", "verified-in-use", "recognized"] as const;
export type ProofStage = (typeof PROOF_STAGES)[number];

export interface TraceProblem { code: "missing-link" | "milestone-mismatch" | "missing-intention" | "unknown-intention" | "stale-evidence" | "invalid-trigger" | "deferral-due" | "regression-open" | "recovery-incomplete"; ref: string; owner: string; message: string }

/**
 * A Plan step that names an intention. "delivers": its title names the ID, as
 * the M1–M5 steps do; only these plan, build or own the intention.
 * "references": only its criteria name it (a mapping or review step); kept for
 * traceability, never counted as delivery.
 */
export interface IntentionStep { role: "delivers" | "references"; plan: string; planTitle: string; planStatus: string; task: string; createdAt: string; title: string; status: LoopTask["status"]; persona: string; links: string[]; mergedAt: string | null; decisions: string[] }
/** `by` is who recorded it, or "record" for what comes from the Asks and Plan steps themselves. */
export interface StageEvidence { at: string; ref: string; by: VisionAuthor["surface"] | "record"; requestId: string }

export interface IntentionTrace {
  id: string;
  name: string;
  milestone: string;
  expectedMilestone: string | null;
  rationale: { promise: string | null; recommendation: string };
  source: { requestId: string; proposalId: string; revision: string };
  owner: string;
  steps: IntentionStep[];
  next:
    | { kind: "step"; task: string; title: string; persona: string }
    | { kind: "deferred"; reason: string; wake: DeferralWake; since: string; due: boolean; owner: string }
    | { kind: "disposed"; disposition: string; into: string | null }
    | { kind: "gap"; owner: string }
    /** Its steps are done, but `stage` isn't shown yet: finished work isn't a kept promise. The owner makes the next move. */
    | { kind: "proof"; stage: ProofStage; owner: string; answer?: Exclude<BenefitAnswer, "helped"> }
    | { kind: "none" };
  /** Each stage separately, as it stands now; null where nothing trustworthy shows it. */
  stages: Record<Stage, StageEvidence | null>;
  /** The highest stage reached without a gap below it. */
  stage: Stage;
  /** Dated verified-in-use and recognition entries, kept after any later regression. */
  wins: Array<StageEvidence & { stage: "verified-in-use" | "recognized" }>;
  regression: (StageEvidence & { owner: string }) | null;
  /** The newest in-use observation that still counts, and the operator's standing answer. `current` is false once something new was seen. */
  observation: (StageEvidence & { answer: { answer: BenefitAnswer; at: string; requestId: string; about: string; current: boolean } | null }) | null;
  disposition: { disposition: string; into: string | null; reason: string; at: string } | null;
  /** Intentions merged into or replaced by this one; their links stay traceable here and on their own rows. */
  absorbed: string[];
  lastReview: { at: string; by: VisionAuthor["surface"] } | null;
  proof: string[];
  stale: StageEvidence[];
}

export interface IntentionTraceView {
  kind: "vision-trace";
  project: string;
  m0: { provedAt: string | null; unmet: string | null; waiting: string[]; proof?: { task: string; attempt: string; owner: string } };
  intentions: IntentionTrace[];
  problems: TraceProblem[];
  authority: { createsWork: false; changesPriorities: false };
}

/** Only the Vision Board's proof step can clear this gate. In particular,
 * "M0.6 fix" is implementation work, even when its PR has landed. */
function m0Proof(project: LoopProject | null, recovery: VisionRecovery): IntentionTraceView["m0"] {
  const pending = (unmet: string) => ({ provedAt: null, unmet, waiting: Object.keys(MILESTONE_MAP) });
  const plans = project?.plans.filter((p) => p.status !== "draft");
  const proofs = project?.tasks.filter((t) => !t.withdrawn
    && isVisionBoardProof(project.slug, plans?.find((p) => p.id === t.planId)?.title, t)) ?? [];
  const proof = proofs.length === 1 ? proofs[0] : undefined;
  if (recovery.status !== "complete") return pending("M0.6 · Recover the vision, both sources and all 14 intentions");
  if (!proof?.acceptance.length) return pending("M0.6 · Prove a fresh agent can recover both levels without reminders");
  const attempt = proof.attempts.at(-1);
  const checks = checksFor(proof.acceptance, reportedChecks(attempt?.report));
  const unmet = checks.find((check) => check.met !== "yes" || !check.evidence.trim());
  if (unmet) return pending("M0.6 · " + unmet.criterion);
  const provedAt = verifiedVisionProofAt(proof);
  if (!provedAt || !attempt) return pending(proof.title);
  return { provedAt, unmet: null, waiting: [], proof: { task: proof.id, attempt: attempt.id, owner: attempt.persona } };
}

export interface MilestoneAchievement {
  project: string;
  milestone: string;
  revision: string;
  at: string;
  proof: { kind: "task"; owner: string; task: string; attempt: string }
    | { kind: "vision-ledger"; owner: "operator"; records: string[] };
}

export type MilestoneEvidence =
  | { status: "unknown" }
  | { status: "verified"; achievements: Array<MilestoneAchievement & { eventId?: string }> };

/** Completion comes from the Vision Board proof and its existing trace gates. */
export function verifiedLandmarks(trace: IntentionTraceView): MilestoneAchievement[] {
  if (trace.project !== ARCADIA_VISION_SOURCES.project || trace.problems.some((p) => p.code === "recovery-incomplete")) return [];
  const { proof, provedAt } = trace.m0;
  if (!proof?.owner || !proof.task || !proof.attempt || !provedAt) return [];
  const base = { project: trace.project };
  const achievements: MilestoneAchievement[] = [{
    ...base, milestone: "M0", revision: proof.attempt, at: provedAt, proof: { kind: "task", ...proof }
  }];
  for (const [milestone, ids] of Object.entries(MILESTONE_MAP)) {
    const current = ids.map((id) => trace.intentions.find((i) => i.id === id));
    if (trace.m0.waiting.includes(milestone) || !current.every((i): i is IntentionTrace => !!i && i.milestone === milestone
      && i.expectedMilestone === milestone && i.stage === "recognized" && !i.regression && !i.stale.length
      && (i.next.kind === "none" || i.next.kind === "disposed"))) continue;
    const records = current.map((i) => ({
      source: i.source.revision, observed: i.stages["verified-in-use"]!, recognized: i.stages.recognized!
    }));
    const times = records.flatMap(({ observed, recognized }) => [observed.at, recognized.at]);
    if (times.some((at) => !Number.isFinite(Date.parse(at)))
      || records.some(({ observed, recognized }) => observed.by === "record" || recognized.by !== "operator")) continue;
    achievements.push({
      ...base, milestone, at: new Date(Math.max(Date.parse(provedAt), ...times.map((at) => Date.parse(at)))).toISOString(),
      // Re-reporting the same observation or recognition does not change the proof identity.
      revision: hash(records.map(({ source, observed }) => [source, observed.ref])),
      proof: { kind: "vision-ledger", owner: "operator", records: records.flatMap(({ observed, recognized }) => [observed.requestId, recognized.requestId]) }
    });
  }
  return achievements;
}

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function cleanText(value: unknown, what: string): string {
  if (typeof value !== "string") throw new TraceRefusal("invalid", `${what} must be text.`);
  const text = redactSecrets(value.replace(/\r\n?/g, "\n").trim());
  if (!text) throw new TraceRefusal("invalid", `${what} is empty.`);
  if (text.length > MAX_TEXT) throw new TraceRefusal("invalid", `${what} is at most ${MAX_TEXT} characters.`);
  return text;
}

function fid(value: unknown): string {
  if (typeof value !== "string" || !F_ID.test(value)) throw new TraceRefusal("invalid", `"${String(value)}" is not an intention id (F01–F14).`);
  return value;
}

/** Why a wake condition is invalid, or null. Context-free checks; references are checked against the view. */
export function wakeProblem(wake: unknown): string | null {
  if (typeof wake !== "object" || wake === null) return "A deferral needs a wake condition: a date, after a Plan step, or after another intention.";
  const w = wake as Record<string, unknown>;
  if (w.kind === "date") return typeof w.on === "string" && /^\d{4}-\d{2}-\d{2}/.test(w.on) && !Number.isNaN(Date.parse(w.on)) ? null : `"${String(w.on)}" is not a date.`;
  if (w.kind === "after-step") return typeof w.task === "string" && w.task.length > 0 ? null : "after-step names a Plan step id.";
  if (w.kind === "after-intention") return typeof w.intention === "string" && F_ID.test(w.intention) ? null : "after-intention names an intention id.";
  return `Unknown wake kind "${String(w.kind)}": use date, after-step or after-intention.`;
}

/**
 * The append-only ledger beside the declared visions. Writes are retry-safe by
 * request id; the same id with other content is refused and writes nothing.
 */
export class VisionLedger {
  constructor(
    private readonly stateDir: string,
    /** The current portfolio view: which Projects are authorized now and at what vision revision. */
    private readonly portfolio: () => PortfolioView,
    private readonly projectExists: (slug: string) => boolean,
    private readonly clock: () => Date = () => new Date()
  ) {}

  get file(): string { return path.join(this.stateDir, "visions", "trace.json"); }

  entries(): LedgerEntry[] { return this.read().entries; }

  private read(): LedgerFile {
    if (!existsSync(this.file)) return { schema: TRACE_SCHEMA, entries: [], receipts: {} };
    const stored = JSON.parse(readFileSync(this.file, "utf8")) as LedgerFile;
    if (stored.schema !== TRACE_SCHEMA) throw new Error(`${this.file} is not an arcadia-vision-trace-v1 file.`);
    return stored;
  }

  record(input: LedgerInput, meta: { requestId: string; by: VisionAuthor }, current?: () => SynthesisView): LedgerReceipt {
    if (typeof meta.requestId !== "string" || !REQUEST_ID.test(meta.requestId)) throw new TraceRefusal("invalid", "requestId must be 8 to 128 letters, digits, dots, dashes, colons or underscores.");
    const surface = meta.by?.surface;
    if (!["operator", "claude", "codex", "opencode"].includes(surface)) throw new TraceRefusal("invalid", "by.surface is operator, claude, codex or opencode.");
    if (OPERATOR_ONLY.has(input?.kind) && surface !== "operator") throw new TraceRefusal("not-operator", `Only the operator records ${input.kind}; agents may record evidence, deferrals and reviews.`);
    const by: VisionAuthor = { surface, ...(meta.by.name ? { name: cleanText(meta.by.name, "name").slice(0, 60) } : {}) };
    // A retry of the same request replays first: validation can depend on state that has since moved
    // (a chosen suggestion is no longer current), and the original write already happened.
    const requestFingerprint = hash({ input, by });
    const prior = this.read().receipts[meta.requestId];
    if (prior?.requestFingerprint === requestFingerprint) return { ...prior, replayed: true };
    return withFileLock(this.file, () => {
      const file = this.read();
      const known = file.receipts[meta.requestId];
      if (known?.requestFingerprint === requestFingerprint) return { ...known, replayed: true };
      const synthesis = input?.kind === "choice" ? current?.() : undefined;
      const entry = this.validate(input, synthesis);
      const fingerprint = hash({ entry, by });
      if (known) {
        if (known.fingerprint !== fingerprint) throw new TraceRefusal("request-reused", `Request id ${meta.requestId} was already used with different content; use a new request id.`);
        return { ...known, replayed: true };
      }
      const stored: LedgerEntry = { ...entry, requestId: meta.requestId, by, at: this.clock().toISOString() };
      if (entry.kind === "link") stored.sourceRevision = this.shareableRevision(entry.project);
      if (entry.kind === "choice") stored.projects = (synthesis?.suggested.find((s) => s.id === entry.suggestion)?.citations ?? []).flatMap((c) => c.project ? [c.project] : []);
      file.entries.push(stored);
      const receipt: LedgerReceipt = { kind: "vision-ledger-receipt", requestId: meta.requestId, entry: entry.kind, replayed: false, fingerprint, requestFingerprint, writes: { ledger: true, visions: false, plans: false, tasks: false, priorities: false, permissions: false } };
      file.receipts[meta.requestId] = receipt;
      writeJsonAtomic(this.file, file);
      return receipt;
    });
  }

  private shareableRevision(slug: string): string {
    const shared = this.portfolio().contributions.find((c) => c.project === slug);
    if (!shared) throw new TraceRefusal("not-shareable", `${slug} has no shareable vision with active capture consent; it can't be linked to the portfolio.`);
    return `${slug}@${shared.revision}`;
  }

  /** Field checks; returns a normalized copy. Nothing is written on refusal. */
  private validate(input: LedgerInput, current?: SynthesisView): LedgerInput {
    switch (input?.kind) {
      case "evidence": {
        if (!["built", "reachable", "in-use", "regression"].includes(input.stage)) throw new TraceRefusal("invalid", "stage is built, reachable, in-use or regression.");
        const ref = cleanText(input.ref, "ref");
        if (input.stage === "in-use" && CODE_REF.test(ref)) throw new TraceRefusal("code-is-not-use", "A pull request or commit shows a code change, not use; cite the observation.");
        return { kind: "evidence", intention: fid(input.intention), stage: input.stage, ref, sourceRevision: cleanText(input.sourceRevision, "sourceRevision"), ...(input.note ? { note: cleanText(input.note, "note") } : {}) };
      }
      case "confirm": {
        const observation = this.read().entries.find((e) => e.requestId === input.observation);
        if (!observation || observation.kind !== "evidence" || observation.stage !== "in-use" || observation.intention !== input.intention) throw new TraceRefusal("invalid", `No in-use observation ${String(input.observation)} for ${String(input.intention)} to confirm.`);
        return { kind: "confirm", intention: fid(input.intention), observation: input.observation };
      }
      case "recognized": {
        const ref = cleanText(input.ref, "ref");
        if (CODE_REF.test(ref)) throw new TraceRefusal("code-is-not-use", "Recognition is the operator's own word, not a code change; cite where they said it.");
        return { kind: "recognized", intention: fid(input.intention), ref, sourceRevision: cleanText(input.sourceRevision, "sourceRevision"), ...(input.note ? { note: cleanText(input.note, "note") } : {}) };
      }
      case "answer": {
        const intentions = Object.entries(MILESTONE_MAP).find(([id]) => id === input.milestone)?.[1];
        if (!intentions) throw new TraceRefusal("invalid", `"${String(input.milestone)}" is not a milestone (M1–M5).`);
        if (!["helped", "did-not-help", "skipped"].includes(input.answer)) throw new TraceRefusal("invalid", "answer is helped, did-not-help or skipped.");
        if (!Array.isArray(input.observations) || input.observations.length === 0) throw new TraceRefusal("invalid", "An answer names the observations it is about.");
        const entries = this.read().entries;
        const observations = [...new Set(input.observations)];
        for (const id of observations) {
          const seen = entries.find((e) => e.requestId === id);
          if (seen?.kind !== "evidence" || seen.stage !== "in-use" || !intentions.includes(seen.intention)) throw new TraceRefusal("invalid", `No in-use observation ${String(id)} for ${input.milestone}.`);
          // The answer is about what was on screen: a newer observation or a regression asks afresh.
          const newest = ofKind(entries, "evidence").filter((e) => e.intention === seen.intention && (e.stage === "regression" || (e.stage === "in-use" && e.sourceRevision === seen.sourceRevision))).at(-1);
          // A page left open across a source change must not reopen what was answered since.
          const answeredSince = ofKind(entries, "answer").some((a) => a.observations.some((o) => entries.findIndex((e) => e.requestId === o && e.kind === "evidence" && e.intention === seen.intention) > entries.indexOf(seen)));
          if (newest?.requestId !== id || answeredSince) throw new TraceRefusal("stale", `Something newer was recorded for ${seen.intention}. Look again before you answer.`);
        }
        return { kind: "answer", milestone: input.milestone, answer: input.answer, observations };
      }
      case "deferral": {
        const problem = wakeProblem(input.wake);
        if (problem) throw new TraceRefusal("invalid", problem);
        return { kind: "deferral", intention: fid(input.intention), reason: cleanText(input.reason, "reason"), wake: input.wake, ...(input.owner ? { owner: cleanText(input.owner, "owner") } : {}) };
      }
      case "resume": return { kind: "resume", intention: fid(input.intention) };
      case "review": {
        if (!Array.isArray(input.intentions) || input.intentions.length === 0) throw new TraceRefusal("invalid", "A review names the intentions it reviewed.");
        return { kind: "review", intentions: input.intentions.map(fid), ...(input.note ? { note: cleanText(input.note, "note") } : {}) };
      }
      case "disposition": {
        if (!["merged", "replaced", "rejected", "retired"].includes(input.disposition)) throw new TraceRefusal("invalid", "disposition is merged, replaced, rejected or retired.");
        if ((input.disposition === "merged" || input.disposition === "replaced") && !input.into) throw new TraceRefusal("invalid", `A ${input.disposition} intention names what it went into.`);
        return { kind: "disposition", intention: fid(input.intention), disposition: input.disposition, ...(input.into ? { into: fid(input.into) } : {}), reason: cleanText(input.reason, "reason") };
      }
      case "aspiration": {
        if (typeof input.aspiration !== "string" || !ASPIRATION_ID.test(input.aspiration)) throw new TraceRefusal("invalid", "aspiration is a short id of lowercase letters, digits and dashes.");
        return { kind: "aspiration", aspiration: input.aspiration, text: cleanText(input.text, "text") };
      }
      case "link": {
        const project = assertSlug(String(input.project));
        if (!this.projectExists(project)) throw new TraceRefusal("invalid", `No registered Project "${project}".`);
        if (!this.read().entries.some((e) => e.kind === "aspiration" && e.aspiration === input.aspiration)) throw new TraceRefusal("invalid", `No declared aspiration "${String(input.aspiration)}".`);
        if (input.stance !== "advances" && input.stance !== "strains") throw new TraceRefusal("invalid", "stance is advances or strains.");
        return { kind: "link", project, aspiration: input.aspiration, milestone: cleanText(input.milestone, "milestone"), evidence: cleanText(input.evidence, "evidence"), stance: input.stance };
      }
      case "unlink": return { kind: "unlink", project: assertSlug(String(input.project)), aspiration: String(input.aspiration) };
      case "standalone": {
        const project = assertSlug(String(input.project));
        if (!this.projectExists(project)) throw new TraceRefusal("invalid", `No registered Project "${project}".`);
        return { kind: "standalone", project, standalone: input.standalone === true, reason: cleanText(input.reason, "reason") };
      }
      case "choice": {
        if (!["adopt", "edit", "dismiss"].includes(input.choice)) throw new TraceRefusal("invalid", "choice is adopt, edit or dismiss.");
        if (!current?.suggested.some((s) => s.id === input.suggestion)) throw new TraceRefusal("invalid", `No current suggestion ${String(input.suggestion)}; read the synthesis again.`);
        if (input.choice === "edit") return { kind: "choice", suggestion: input.suggestion, choice: "edit", text: cleanText(input.text, "text") };
        return { kind: "choice", suggestion: input.suggestion, choice: input.choice };
      }
      default: throw new TraceRefusal("invalid", `Unknown entry kind "${String((input as { kind?: unknown })?.kind)}".`);
    }
  }
}

type Of<K extends LedgerInput["kind"]> = LedgerEntry & Extract<LedgerInput, { kind: K }>;
const ofKind = <K extends LedgerInput["kind"]>(entries: LedgerEntry[], kind: K): Of<K>[] => entries.filter((e) => e.kind === kind) as Of<K>[];
const ev = (e: LedgerEntry & { ref: string }): StageEvidence => ({ at: e.at, ref: e.ref, by: e.by.surface, requestId: e.requestId });

/** Plan steps of a Project that name an F ID in their title or criteria. Withdrawn steps are left out. */
function citingSteps(project: LoopProject | null): Map<string, IntentionStep[]> {
  const steps = new Map<string, IntentionStep[]>();
  for (const task of project?.tasks ?? []) {
    if (task.withdrawn) continue;
    const plan = project!.plans.find((p) => p.id === task.planId);
    if (!plan) continue;
    // A range ("F01–F14") refers to the whole set, not to any one intention.
    const cited = (text: string) => text.replace(F_RANGE, " ").match(F_REF) ?? [];
    const delivers = new Set(cited(task.title));
    const ids = new Set([...delivers, ...task.acceptance.flatMap(cited)]);
    for (const id of ids) {
      const step: IntentionStep = {
        role: delivers.has(id) ? "delivers" : "references",
        plan: plan.id, planTitle: plan.title, planStatus: plan.status, task: task.id, createdAt: task.createdAt, title: task.title, status: task.status, persona: task.persona,
        links: [...new Set(task.attempts.flatMap((a) => a.links))], mergedAt: task.mergedAt ?? null,
        decisions: task.attempts.flatMap((a) => a.report?.decisions ?? [])
      };
      steps.set(id, [...(steps.get(id) ?? []), step]);
    }
  }
  return steps;
}

/** `seen` is what the answer was about; `through` is the last observation the operator has responded to, even with a skip. */
type StandingAnswer = { entry: Of<"answer">; seen: Of<"evidence">; through: Of<"evidence"> };

/**
 * The operator's latest answer about each intention, and the ledger as those answers leave it. "Yes" both confirms the
 * observation and recognizes the benefit. The latest word stands: a later answer withdraws an earlier one, and "no" also
 * withdraws a recognition recorded in the terminal. A skip is no answer, so it never replaces a yes or a no. A regression or a new source revision closes what came before it,
 * so a dated win earned earlier is kept.
 */
function applyAnswers(entries: LedgerEntry[]): { entries: LedgerEntry[]; standing: Map<string, StandingAnswer> } {
  const byId = new Map(entries.map((e) => [e.requestId, e] as const));
  const standing = new Map<string, StandingAnswer>();
  const recognized = new Map<string, Of<"recognized">[]>();
  const withdrawn = new Set<string>();
  const covered = (e: Of<"answer">) => e.observations.map((id) => byId.get(id)).filter((x): x is Of<"evidence"> => x?.kind === "evidence");
  const word = (e: LedgerEntry, intention: string) => `${e.requestId}:${intention}`;
  for (const e of entries) {
    if (e.kind === "evidence" && e.stage === "regression") {
      standing.delete(e.intention);
      recognized.delete(e.intention);
    } else if (e.kind === "recognized") {
      recognized.set(e.intention, [...(recognized.get(e.intention) ?? []), e]);
      if (standing.get(e.intention)?.entry.answer !== "helped") standing.delete(e.intention);
    } else if (e.kind === "answer") {
      for (const seen of covered(e)) {
        const { intention, sourceRevision } = seen;
        const prior = standing.get(intention);
        if (e.answer === "skipped" && prior?.seen.sourceRevision === sourceRevision && prior.entry.answer !== "skipped") {
          standing.set(intention, { ...prior, through: seen });
          continue;
        }
        if (prior?.seen.sourceRevision === sourceRevision) withdrawn.add(word(prior.entry, intention));
        if (e.answer === "did-not-help") for (const r of recognized.get(intention) ?? []) if (r.sourceRevision === sourceRevision) withdrawn.add(word(r, intention));
        standing.set(intention, { entry: e, seen, through: seen });
      }
    }
  }
  return { standing, entries: entries.flatMap((e): LedgerEntry[] => {
    if (e.kind === "recognized") return withdrawn.has(word(e, e.intention)) ? [] : [e];
    if (e.kind !== "answer" || e.answer !== "helped") return [e];
    return [e, ...covered(e).filter((seen) => !withdrawn.has(word(e, seen.intention))).flatMap(({ intention, sourceRevision, requestId }): LedgerEntry[] => [
      { kind: "confirm", intention, observation: requestId, requestId: `${e.requestId}:confirm:${intention}`, by: e.by, at: e.at },
      { kind: "recognized", intention, ref: "Answered “Yes, it helped” in Vision", sourceRevision, requestId: `${e.requestId}:recognized:${intention}`, by: e.by, at: e.at }
    ])];
  }) };
}

/**
 * Each intention's trace for one Project: derived, read-only and the same for
 * the same inputs. Problems name an owner; gaps go to Rowan.
 */
export function traceIntentions(recovery: VisionRecovery, project: LoopProject | null, recorded: LedgerEntry[], now: Date): IntentionTraceView {
  const { entries, standing } = applyAnswers(recorded);
  const problems: TraceProblem[] = [];
  if (recovery.status !== "complete") {
    problems.push({ code: "recovery-incomplete", ref: recovery.project, owner: GAP_OWNER, message: `Vision recovery is incomplete (${recovery.problems.length} problem(s)); the trace shows what was recovered.` });
  }
  const steps = citingSteps(project);
  const known = new Set(recovery.intentions.map((it) => it.id));
  const expected = new Map(Object.entries(MILESTONE_MAP).flatMap(([m, ids]) => ids.map((id) => [id, m] as const)));
  for (const id of expected.keys()) {
    if (!known.has(id)) problems.push({ code: "missing-intention", ref: id, owner: GAP_OWNER, message: `${id} is mapped to ${expected.get(id)} but was not recovered.` });
  }
  for (const id of steps.keys()) {
    if (!known.has(id)) problems.push({ code: "unknown-intention", ref: id, owner: GAP_OWNER, message: `Plan step ${steps.get(id)![0].task} cites ${id}, which the recovered vision doesn't define.` });
  }
  for (const e of entries) {
    if ("intention" in e && !known.has(e.intention)) problems.push({ code: "unknown-intention", ref: e.intention, owner: GAP_OWNER, message: `Ledger entry ${e.requestId} names ${e.intention}, which the recovered vision doesn't define.` });
  }
  const dispositions = ofKind(entries, "disposition");
  const taskIds = new Set(project?.tasks.map((t) => t.id) ?? []);
  const seq = new Map(entries.map((e, i) => [e.requestId, i]));

  const intentions = recovery.intentions.map((it): IntentionTrace => {
    const revision = recovery.sources.flow.readFrom?.fingerprint ?? "";
    const mine = entries.filter((e) => "intention" in e && e.intention === it.id);
    const cites = steps.get(it.id) ?? [];
    const own = cites.filter((s) => s.role === "delivers");
    const expectedMilestone = expected.get(it.id) ?? null;
    if (expectedMilestone !== it.milestone) {
      problems.push({ code: "milestone-mismatch", ref: it.id, owner: GAP_OWNER, message: `${it.id} is ${it.milestone} in the recovered Ask but ${expectedMilestone ?? "unmapped"} in the Plan's map.` });
    }
    const evidence = ofKind(mine, "evidence");
    const recognitions = ofKind(mine, "recognized");
    const stale = [...evidence, ...recognitions].filter((e) => e.sourceRevision !== revision);
    for (const e of stale) {
      const checked = [...evidence, ...recognitions].some((newer) => newer.sourceRevision === revision
        && (seq.get(newer.requestId) ?? -1) > (seq.get(e.requestId) ?? -1)
        && ("stage" in newer ? newer.stage : newer.kind) === ("stage" in e ? e.stage : e.kind));
      if (!checked) problems.push({ code: "stale-evidence", ref: it.id, owner: GAP_OWNER, message: `${it.id} evidence ${e.requestId} was checked against source revision ${e.sourceRevision.slice(0, 12)}, not the current ${revision.slice(0, 12)}; it counts for nothing until rechecked.` });
    }
    const fresh = evidence.filter((e) => e.sourceRevision === revision);
    const confirms = ofKind(mine, "confirm");
    // Ledger order, not clock time, decides what came later: two entries may share a millisecond.
    const order = (x: { requestId: string }) => seq.get(x.requestId) ?? -1;
    const latest = <T extends { requestId: string }>(xs: T[]): T | null => xs.reduce<T | null>((best, x) => (!best || order(x) >= order(best) ? x : best), null);

    // Wins: each confirmed in-use observation (dated at the confirmation) and each recognition.
    const wins: IntentionTrace["wins"] = [
      ...evidence.filter((e) => e.stage === "in-use").flatMap((e) => {
        const c = confirms.find((x) => x.observation === e.requestId);
        // Dated and ordered by the operator's confirmation; the ref is the observation.
        return c ? [{ ...ev(e), at: c.at, requestId: c.requestId, stage: "verified-in-use" as const }] : [];
      }),
      ...recognitions.map((e) => ({ ...ev(e), stage: "recognized" as const }))
    ].sort((a, b) => (seq.get(a.requestId) ?? 0) - (seq.get(b.requestId) ?? 0));
    // A regression reopens the intention even when checked against an older source revision:
    // a reported failure stays open until a newer confirmed observation clears it.
    const lastRegression = latest(evidence.filter((e) => e.stage === "regression"));
    const currentConfirmations = new Set(confirms.filter((c) => fresh.some((e) => e.requestId === c.observation
      && (!lastRegression || order(e) > order(lastRegression)))).map((c) => c.requestId));
    const lastVerified = latest(wins.filter((w) => w.stage === "verified-in-use" && currentConfirmations.has(w.requestId)));
    const lastRecognized = latest(recognitions.filter((e) => e.sourceRevision === revision).map(ev));
    // A regression holds until a newer confirmed observation; the dated wins stay in `wins`.
    const holds = (x: StageEvidence | null): StageEvidence | null => (x && (!lastRegression || order(x) > order(lastRegression)) ? { at: x.at, ref: x.ref, by: x.by, requestId: x.requestId } : null);

    const builtStep = own.find((s) => s.status === "done" && s.mergedAt);
    const builtEvidence = latest(fresh.filter((e) => e.stage === "built"));
    const reachable = latest(fresh.filter((e) => e.stage === "reachable"));
    const flow = recovery.sources.flow.readFrom;
    const stages: IntentionTrace["stages"] = {
      captured: { at: flow?.createdAt ?? "", ref: `${it.source.requestId}#${it.criterionIndex + 1}`, by: "record", requestId: it.source.requestId },
      planned: own.length ? { at: own[0].createdAt, ref: own[0].task, by: "record", requestId: own[0].plan } : null,
      // Built needs a done step: a step whose work landed, or recorded built evidence for a done step. Nothing else.
      built: builtStep ? { at: builtStep.mergedAt!, ref: builtStep.links[0] ?? builtStep.task, by: "record", requestId: builtStep.task }
        : builtEvidence && own.some((s) => s.status === "done") ? ev(builtEvidence) : null,
      reachable: reachable ? ev(reachable) : null,
      "verified-in-use": holds(lastVerified),
      recognized: holds(lastRecognized)
    };
    let stage: Stage = "captured";
    for (const s of STAGES) { if (stages[s]) stage = s; else break; }

    const nextStep = own.find((s) => s.planStatus === "approved" && !["done", "skipped"].includes(s.status));
    const owner = nextStep?.persona ?? GAP_OWNER;
    const open = lastRegression && !(lastVerified && order(lastVerified) > order(lastRegression)) ? { ...ev(lastRegression), owner } : null;
    if (open) problems.push({ code: "regression-open", ref: it.id, owner, message: `${it.id} failed a check on ${open.at}${lastVerified ? ` after its verified win of ${lastVerified.at}` : ""}; it stays open with ${owner}.` });

    const seen = latest(fresh.filter((e) => e.stage === "in-use" && (!lastRegression || order(e) > order(lastRegression))));
    const said = standing.get(it.id);
    const observation: IntentionTrace["observation"] = seen && { ...ev(seen), answer: said?.seen.sourceRevision === revision
      // The same observation recorded twice is nothing new.
      ? { answer: said.entry.answer, at: said.entry.at, requestId: said.entry.requestId, about: said.seen.ref,
          current: fresh.every((e) => e.stage !== "in-use" || order(e) <= order(said.through) || e.ref === said.through.ref || e.ref === said.seen.ref) } : null };

    const disposed = latest(dispositions.filter((d) => d.intention === it.id));
    const deferral = latest(ofKind(mine, "deferral"));
    const resumed = deferral ? ofKind(mine, "resume").some((r) => order(r) > order(deferral)) : true;
    let next: IntentionTrace["next"];
    if (disposed) {
      next = { kind: "disposed", disposition: disposed.disposition, into: disposed.into ?? null };
    } else if (deferral && !resumed) {
      const w = deferral.wake;
      const deferredOwner = deferral.owner ?? GAP_OWNER;
      let invalid: string | null = wakeProblem(w);
      if (!invalid && w.kind === "after-step" && !taskIds.has(w.task)) invalid = `waits on Plan step ${w.task}, which doesn't exist.`;
      if (!invalid && w.kind === "after-intention" && (!known.has(w.intention) || w.intention === it.id)) invalid = `waits on ${w.intention}, which isn't another recovered intention.`;
      if (invalid) problems.push({ code: "invalid-trigger", ref: it.id, owner: deferredOwner, message: `${it.id}'s deferral ${invalid}` });
      const due = !invalid && (w.kind === "date" ? Date.parse(w.on) <= now.getTime()
        : w.kind === "after-step" ? project!.tasks.some((t) => t.id === w.task && t.status === "done")
        : (steps.get(w.intention) ?? []).some((s) => s.role === "delivers" && s.status === "done" && s.mergedAt));
      if (due) problems.push({ code: "deferral-due", ref: it.id, owner: deferredOwner, message: `${it.id}'s deferral (${deferral.reason}) is due; it returns to ${deferredOwner}.` });
      next = { kind: "deferred", reason: deferral.reason, wake: w, since: deferral.at, due, owner: deferredOwner };
    } else if (nextStep) {
      next = { kind: "step", task: nextStep.task, title: nextStep.title, persona: nextStep.persona };
    } else if (own.every((s) => s.status === "skipped") || (open && !observation)) {
      // A regression seen working again waits on proof below; it stays open until the operator confirms it.
      next = { kind: "gap", owner: GAP_OWNER };
      if (own.length === 0) problems.push({ code: "missing-link", ref: it.id, owner: GAP_OWNER, message: `${it.id} has no Plan step that delivers it (its ID in the step's title), deferral or disposition; Rowan owns the gap.` });
      else if (own.every((s) => s.status === "skipped")) problems.push({ code: "missing-link", ref: it.id, owner: GAP_OWNER, message: `${it.id} has only skipped delivering steps and no deferral or disposition.` });
    } else {
      const unproven = own.some((s) => s.status === "done") ? PROOF_STAGES.find((s) => !stages[s]) : undefined;
      // Only the operator confirms an observation or recognizes the benefit.
      const theirs = (unproven === "recognized" || unproven === "verified-in-use") && !!observation;
      const answer = theirs && observation.answer?.current ? observation.answer.answer : undefined;
      next = !unproven ? open ? { kind: "gap", owner: GAP_OWNER } : { kind: "none" }
        // Once answered, it isn't asked again until something new is seen in use.
        : answer && answer !== "helped" ? { kind: "proof", stage: unproven, owner: GAP_OWNER, answer }
        : { kind: "proof", stage: unproven, owner: theirs ? "operator" : GAP_OWNER };
    }
    const reviews = ofKind(entries, "review").filter((r) => r.intentions.includes(it.id));
    const lastReview = latest(reviews);
    const proof = [...new Set([stages.built?.ref, stages.reachable?.ref, stages["verified-in-use"]?.ref, stages.recognized?.ref].filter((x): x is string => Boolean(x)))];
    return {
      id: it.id, name: it.name, milestone: it.milestone, expectedMilestone,
      rationale: { promise: it.motivation, recommendation: it.recommendation },
      source: { requestId: it.source.requestId, proposalId: it.source.proposalId, revision },
      owner: next.kind === "deferred" ? next.owner : open ? open.owner : owner,
      steps: cites, next, stages, stage, wins, regression: open, observation,
      disposition: disposed ? { disposition: disposed.disposition, into: disposed.into ?? null, reason: disposed.reason, at: disposed.at } : null,
      absorbed: dispositions.filter((d) => d.into === it.id).map((d) => d.intention).sort(),
      lastReview: lastReview ? { at: lastReview.at, by: lastReview.by.surface } : null,
      proof, stale: stale.map(ev)
    };
  });
  return { kind: "vision-trace", project: recovery.project, m0: m0Proof(project, recovery), intentions, problems, authority: { createsWork: false, changesPriorities: false } };
}

// ---- Portfolio aspirations, links and the suggested synthesis ----

export interface AspirationLink { requestId: string; project: string; aspiration: string; milestone: string; evidence: string; stance: "advances" | "strains"; sourceRevision: string; currentRevision: string; stale: boolean; staleReason?: string; at: string }

export interface PortfolioTraceView {
  kind: "portfolio-trace";
  aspirations: Array<{ id: string; text: string; history: Array<{ text: string; at: string }>; contributions: AspirationLink[]; noContribution: boolean }>;
  /** Every registered Project: its own vision is shown only when authorized, and never changed. */
  projects: Array<{ project: string; authorized: boolean; ownVision: { revision: number; text: string } | null; standalone: { reason: string; at: string } | null; aspirations: string[] }>;
  /** Links and choices from Projects whose access was revoked: counted, never quoted. */
  suppressed: number;
}

/** Many Projects to many aspirations, each link traced to its milestone, evidence and source revision. */
export function portfolioTrace(portfolio: PortfolioView, projectSlugs: string[], entries: LedgerEntry[], hasMilestone?: (project: string, id: string) => boolean): PortfolioTraceView {
  const authorized = new Map(portfolio.contributions.map((c) => [c.project, c]));
  const ids = [...new Set(ofKind(entries, "aspiration").map((a) => a.aspiration))];
  const active = new Map<string, { link: Of<"link">; aspirationText?: string }>();
  const aspirationText = new Map<string, string>();
  for (const e of entries) {
    if (e.kind === "aspiration") aspirationText.set(e.aspiration, e.text);
    if (e.kind === "link") active.set(JSON.stringify([e.project, e.aspiration, e.milestone]), { link: e, aspirationText: aspirationText.get(e.aspiration) });
    if (e.kind === "unlink") for (const [key, { link }] of active) if (link.project === e.project && link.aspiration === e.aspiration) active.delete(key);
  }
  let suppressed = 0;
  const links: AspirationLink[] = [...active.values()].flatMap(({ link: l, aspirationText: from }) => {
    const shared = authorized.get(l.project);
    if (!shared) { suppressed++; return []; }
    const currentRevision = `${l.project}@${shared.revision}`;
    const staleReason = l.sourceRevision !== currentRevision ? "the Project vision changed"
      : from !== aspirationText.get(l.aspiration) ? "the declared aspiration changed"
      : /^(plan|task)_[a-z0-9]+$/i.test(l.milestone) && hasMilestone?.(l.project, l.milestone) === false ? "the local milestone link is missing" : undefined;
    return [{ requestId: l.requestId, project: l.project, aspiration: l.aspiration, milestone: l.milestone, evidence: l.evidence, stance: l.stance,
      sourceRevision: l.sourceRevision ?? "", currentRevision, stale: !!staleReason, ...(staleReason ? { staleReason } : {}), at: l.at }];
  });
  const aspirations = ids.map((id) => {
    const history = ofKind(entries, "aspiration").filter((a) => a.aspiration === id).map((a) => ({ text: a.text, at: a.at }));
    const contributions = links.filter((l) => l.aspiration === id);
    return { id, text: history.at(-1)!.text, history, contributions, noContribution: contributions.length === 0 };
  });
  const projects = [...projectSlugs].sort().map((slug) => {
    const shared = authorized.get(slug);
    const marks = ofKind(entries, "standalone").filter((s) => s.project === slug);
    const mark = marks.at(-1);
    return {
      project: slug,
      authorized: Boolean(shared),
      ownVision: shared ? { revision: shared.revision, text: shared.text } : null,
      standalone: shared && mark?.standalone ? { reason: mark.reason, at: mark.at } : null,
      aspirations: shared ? [...new Set(links.filter((l) => l.project === slug).map((l) => l.aspiration))] : []
    };
  });
  return { kind: "portfolio-trace", aspirations, projects, suppressed };
}

export interface Citation { project?: string; revision?: string; aspiration?: string; milestone?: string; evidence?: string; link?: string }
export interface Suggestion {
  id: string;
  kind: "theme" | "tension" | "opportunity" | "uncertainty";
  /** Derived text: a suggestion, never the operator's words. */
  text: string;
  citations: Citation[];
  inferred: true;
  status: "suggested" | "adopted" | "edited" | "dismissed";
  /** The operator's latest choice, with their own words for an edit. */
  choice: { choice: "adopt" | "edit" | "dismiss"; text: string | null; at: string; requestId: string } | null;
}

export interface SynthesisView {
  kind: "portfolio-synthesis";
  /** The operator's own words: the portfolio vision and the aspirations. */
  declared: { portfolioVision: string | null; aspirations: Array<{ id: string; text: string }> };
  /** What was observed: each authorized link's evidence, as recorded. */
  observed: AspirationLink[];
  /** Derived suggestions with citations; the operator's choices sit beside each, never over it. */
  suggested: Suggestion[];
  /** Adopted or edited suggestions no longer derived from current sources (inputs changed), still the operator's choice. */
  heldChoices: Array<{ suggestion: string; choice: string; text: string | null; at: string }>;
  suppressed: number;
  authority: { changesGoals: false; changesPermissions: false; changesPriorities: false };
}

const STOP = new Set(["about", "across", "after", "their", "there", "these", "those", "which", "where", "while", "every", "other", "still", "being", "would", "could", "should", "under", "again", "without", "within", "through"]);
const words = (text: string) => new Set((text.toLowerCase().match(/\p{L}{5,}/gu) ?? []).filter((w) => !STOP.has(w)));

/**
 * The suggested portfolio synthesis: explicit links first, then words shared
 * by authorized Project visions. Deterministic: the same sources give the same
 * suggestions and ids. Only authorized contributions are read.
 */
export function suggestSynthesis(portfolio: PortfolioView, trace: PortfolioTraceView, entries: LedgerEntry[]): SynthesisView {
  const raw: Array<Omit<Suggestion, "id" | "inferred" | "status" | "choice">> = [];
  const linkCite = (l: AspirationLink): Citation => ({ project: l.project, revision: l.sourceRevision, aspiration: l.aspiration, milestone: l.milestone, evidence: l.evidence, link: l.requestId });
  const names = (xs: string[]) => [...new Set(xs)].sort().join(", ");
  for (const a of trace.aspirations) {
    const advances = a.contributions.filter((l) => !l.stale && l.stance === "advances");
    const strains = a.contributions.filter((l) => !l.stale && l.stance === "strains");
    const advancing = new Set(advances.map((l) => l.project));
    if (advancing.size >= 2) raw.push({ kind: "theme", text: `${names([...advancing])} each advance "${a.text}".`, citations: advances.map(linkCite) });
    const conflicted = new Set(strains.map((l) => l.project).filter((p) => advancing.has(p)));
    for (const p of [...conflicted].sort()) {
      raw.push({ kind: "uncertainty", text: `Sources conflict on whether ${p} advances or strains "${a.text}".`, citations: a.contributions.filter((l) => l.project === p).map(linkCite) });
    }
    const straining = strains.filter((l) => !conflicted.has(l.project));
    if (straining.length && advances.some((l) => !conflicted.has(l.project))) {
      raw.push({ kind: "tension", text: `${names(straining.map((l) => l.project))} strain "${a.text}" while ${names(advances.filter((l) => !conflicted.has(l.project)).map((l) => l.project))} advance it.`, citations: [...advances, ...straining].map(linkCite) });
    } else if (straining.length) {
      raw.push({ kind: "tension", text: `${names(straining.map((l) => l.project))} strain the declared aspiration "${a.text}".`, citations: straining.map(linkCite) });
    }
    if (a.noContribution) raw.push({ kind: "opportunity", text: `No Project contributes to "${a.text}" yet.`, citations: [{ aspiration: a.id }] });
    for (const l of a.contributions.filter((x) => x.stale)) {
      raw.push({ kind: "uncertainty", text: `Recheck ${l.project}'s link to "${a.text}" because ${l.staleReason ?? "the source changed"}.`, citations: [linkCite(l)] });
    }
  }
  // Shared words across authorized visions, leaving out stand-alone Projects.
  const standalone = new Set(trace.projects.filter((p) => p.standalone).map((p) => p.project));
  const visions = portfolio.contributions.filter((c) => !standalone.has(c.project)).sort((a, b) => a.project.localeCompare(b.project));
  const byWord = new Map<string, typeof visions>();
  for (const v of visions) for (const w of words(v.text)) byWord.set(w, [...(byWord.get(w) ?? []), v]);
  for (const [w, vs] of [...byWord.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (vs.length < 2) continue;
    raw.push({ kind: "theme", text: `"${w}" appears in the visions of ${names(vs.map((v) => v.project))}; inferred from shared words, not a link.`, citations: vs.map((v) => ({ project: v.project, revision: `${v.project}@${v.revision}` })) });
  }

  const choices = ofKind(entries, "choice");
  const authorized = new Set(portfolio.contributions.map((c) => c.project));
  const suggested: Suggestion[] = raw.map((s) => {
    const id = `sug_${hash([s.kind, s.text, s.citations]).slice(0, 16)}`;
    const last = choices.filter((c) => c.suggestion === id).at(-1);
    return {
      ...s, id, inferred: true,
      status: !last ? "suggested" : last.choice === "adopt" ? "adopted" : last.choice === "edit" ? "edited" : "dismissed",
      choice: last ? { choice: last.choice, text: last.text ?? null, at: last.at, requestId: last.requestId } : null
    };
  });
  const derived = new Set(suggested.map((s) => s.id));
  let suppressed = trace.suppressed;
  const lastChoice = new Map<string, Of<"choice">>();
  for (const c of choices) lastChoice.set(c.suggestion, c);
  const heldChoices = [...lastChoice.values()].filter((c) => !derived.has(c.suggestion) && c.choice !== "dismiss").flatMap((c) => {
    if ((c.projects ?? []).some((p) => !authorized.has(p))) { suppressed++; return []; }
    return [{ suggestion: c.suggestion, choice: c.choice, text: c.text ?? null, at: c.at }];
  });
  return {
    kind: "portfolio-synthesis",
    declared: { portfolioVision: portfolio.current?.text ?? null, aspirations: trace.aspirations.map((a) => ({ id: a.id, text: a.text })) },
    observed: trace.aspirations.flatMap((a) => a.contributions),
    suggested, heldChoices, suppressed,
    authority: { changesGoals: false, changesPermissions: false, changesPriorities: false }
  };
}
