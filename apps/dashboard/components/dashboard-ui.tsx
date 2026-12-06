import {
  AlertTriangle,
  Archive,
  BookOpenText,
  CheckCircle2,
  Circle,
  Clock3,
  FileText,
  History,
  PauseCircle,
  Play,
  Radio,
  Sparkles
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { useState } from "react";
import { ActionAdvice } from "./action-advice";
import { copyText } from "../lib/copy-text";
import { useEnrichment } from "../hooks/use-enrichment";
import type { EnrichmentKind } from "../lib/enrichment/registry";
import type {
  DashboardAgentSession,
  DashboardArtifact,
  DashboardAttentionItem,
  DashboardActivityEvent,
  DashboardBackBurnerItem,
  DashboardBloggingSnapshot,
  DashboardDailyAdvantage,
  DashboardMilestone,
  DashboardProject,
  DashboardRebusterSnapshot,
  DashboardReviewItem,
  DashboardRun
} from "../lib/types";

interface MetricProps {
  label: string;
  value: number;
  tone: "green" | "gold" | "clay" | "steel" | "neutral";
}

export function Metric({ label, value, tone }: MetricProps) {
  const toneClass = {
    green: "border-moss text-moss",
    gold: "border-gold text-gold",
    clay: "border-clay text-clay",
    steel: "border-steel text-steel",
    neutral: "border-line text-ink"
  }[tone];

  return (
    <div className={`min-w-0 rounded-md border bg-panel p-3 shadow-soft ${toneClass}`}>
      <div className="min-w-0 text-2xl font-semibold leading-none">{value}</div>
      <div className="mt-1 min-w-0 break-words text-xs font-medium uppercase leading-4 tracking-wide text-muted">
        {label}
      </div>
    </div>
  );
}

export function StatusBadge({ status, label }: { status: string; label: string }) {
  const className = statusClass(status);
  return (
    <span className={`inline-flex h-7 items-center rounded-md border px-2 text-xs font-semibold ${className}`}>
      {label}
    </span>
  );
}

export function EmptyState({ text }: { text: string }) {
  return (
    <div className="rounded-md border border-dashed border-line bg-panel px-4 py-8 text-center text-sm text-muted">
      {text}
    </div>
  );
}

export function ErrorState({ message, title = "Snapshot unavailable" }: { message: string; title?: string }) {
  return (
    <div className="rounded-md border border-clay bg-panel p-4 text-sm text-clay">
      <div className="flex items-center gap-2 font-semibold">
        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
        {title}
      </div>
      <p className="mt-2 whitespace-pre-wrap break-words text-ink">{message}</p>
    </div>
  );
}

export function LoadingState() {
  return (
    <div className="grid gap-3">
      {Array.from({ length: 4 }).map((_, index) => (
        <div key={index} className="h-24 animate-pulse rounded-md border border-line bg-panel" />
      ))}
    </div>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid min-w-0 gap-3">
      <h2 className="min-w-0 text-base font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export function DailyAdvantageCard({
  advantage,
  pending,
  onPrepare
}: {
  advantage: DashboardDailyAdvantage;
  pending: boolean;
  onPrepare: (advantage: DashboardDailyAdvantage) => void;
}) {
  return (
    <article className="min-w-0 rounded-md border border-moss/40 bg-panel p-4 shadow-soft sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-moss">{advantage.projectName}</p>
          <h3 className="mt-1 break-words text-lg font-semibold leading-6">{advantage.actionTitle}</h3>
        </div>
        <StatusBadge status={advantage.status === "prepared" ? "open" : "ready"} label={advantage.statusLabel} />
      </div>
      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
        <Field label="Milestone" value={advantage.milestoneTitle} />
        <Field label="Expected Artifact" value={advantage.expectedArtifact} />
        <div className="sm:col-span-2"><Field label="Why It Matters" value={advantage.whyItMatters} /></div>
        <div className="sm:col-span-2"><Field label="Why Now" value={advantage.whyNow} /></div>
      </dl>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {advantage.status === "prepared" ? (
          <Link
            href="/review"
            className="inline-flex min-h-11 items-center gap-2 rounded-md border border-moss/30 bg-moss/10 px-4 text-sm font-semibold text-moss transition hover:border-moss"
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            Open Review
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => onPrepare(advantage)}
            disabled={pending}
            className="inline-flex min-h-11 items-center gap-2 rounded-md border border-moss/30 bg-moss/10 px-4 text-sm font-semibold text-moss transition hover:border-moss disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            {pending ? "Preparing…" : "Prepare Planning Decision"}
          </button>
        )}
        <Link
          href={`/projects/${encodeURIComponent(advantage.projectId)}`}
          className="inline-flex min-h-11 items-center rounded-md border border-line px-4 text-sm font-semibold text-muted transition hover:border-steel hover:text-steel"
        >
          View Project
        </Link>
      </div>
      <div className="mt-3">
        <ActionAdvice
          target={composeAdviceTarget([
            ["Action", advantage.actionTitle],
            ["Project", advantage.projectName],
            ["Milestone", advantage.milestoneTitle],
            ["Expected Artifact", advantage.expectedArtifact],
            ["Why It Matters", advantage.whyItMatters],
            ["Why Now", advantage.whyNow]
          ])}
        />
      </div>
    </article>
  );
}

export function ProjectCard({ project }: { project: DashboardProject }) {
  return (
    <article className="min-w-0 rounded-md border border-line bg-panel p-4 shadow-soft">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold leading-6">
            <Link href={`/projects/${encodeURIComponent(project.id)}`} className="transition hover:text-steel">
              {project.name}
            </Link>
          </h3>
          <p className="mt-1 text-sm leading-5 text-muted">{project.mission}</p>
        </div>
        <StatusBadge status={project.status} label={project.statusLabel} />
      </div>
      {project.setupWarnings.length > 0 ? (
        <div className="mt-4 rounded-md border border-clay/30 bg-clay/10 px-3 py-2 text-sm font-medium text-clay">
          {project.setupWarnings[0]}
        </div>
      ) : null}
      <dl className="mt-4 grid gap-3 text-sm">
        <Field label="Repository" value={project.repoPath ?? "Not configured"} />
        <Field label="Outcome" value={project.outcome ?? project.goal ?? "None"} />
        <Field label="Current Milestone" value={project.currentMilestone ?? "None"} />
        <Field label="Next Action" value={project.nextAction ?? "None"} />
        <Field label="Last Artifact" value={project.lastArtifact?.title ?? "None"} />
      </dl>
      <div className="mt-4">
        <Link
          href={`/projects/${encodeURIComponent(project.id)}`}
          className="inline-flex min-h-10 items-center rounded-md border border-steel/30 bg-steel/10 px-3 text-sm font-semibold text-steel transition hover:border-steel"
        >
          {project.repoPath ? "View Details" : "Set Repository Path"}
        </Link>
      </div>
    </article>
  );
}

export function AttentionCard({
  item,
  pendingAction,
  onReviewAction,
  confirmActions = false,
  rankReasons
}: {
  item: DashboardAttentionItem;
  pendingAction?: string | null;
  onReviewAction?: (item: DashboardAttentionItem, action: "approve" | "reject" | "defer") => void;
  confirmActions?: boolean;
  rankReasons?: Array<{ label: string; detail: string }>;
}) {
  const Icon = item.severity === "blocked" ? AlertTriangle : Radio;
  const [confirmingAction, setConfirmingAction] = useState<DashboardAttentionItem["primaryActions"][number] | null>(null);
  const [actionReceipt, setActionReceipt] = useState<DashboardAttentionItem["primaryActions"][number] | null>(null);

  function chooseAction(action: DashboardAttentionItem["primaryActions"][number]) {
    if (confirmActions) {
      setActionReceipt(null);
      setConfirmingAction(action);
      return;
    }
    if (action.reviewAction) {
      onReviewAction?.(item, action.reviewAction);
    }
  }

  function confirmAttentionAction() {
    if (!confirmingAction) return;
    if (confirmingAction.reviewAction) {
      onReviewAction?.(item, confirmingAction.reviewAction);
    }
    setActionReceipt(confirmingAction);
    setConfirmingAction(null);
  }

  return (
    <article className="min-w-0 rounded-md border border-line bg-panel p-4 shadow-soft">
      <div className="flex min-w-0 items-start gap-3">
        <Icon className={`mt-1 h-4 w-4 shrink-0 ${item.severity === "blocked" ? "text-clay" : "text-gold"}`} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="break-words text-base font-semibold leading-6">{item.reason}</h3>
              <p className="mt-1 break-words text-sm text-muted">{item.projectName ?? "Unassigned"}</p>
            </div>
            <StatusBadge status={item.status} label={item.kind === "codex_packet" ? item.statusLabel : labelAttentionKind(item.kind)} />
          </div>
          {rankReasons?.length ? (
            <ul className="mt-3 grid gap-1 rounded-md border border-line bg-canvas/60 p-3 text-xs">
              {rankReasons.map((reason) => (
                <li key={reason.label} className="flex gap-2">
                  <span className="shrink-0 font-semibold uppercase tracking-wide text-muted">{reason.label}</span>
                  <span className="text-ink/80">{reason.detail}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <dl className="mt-4 grid gap-3 text-sm">
            {item.interpretation ? <Field label="Interpretation" value={item.interpretation} /> : null}
            {item.milestone ? <Field label="Milestone" value={item.milestone} /> : null}
            {item.outcome ? <Field label="Outcome" value={item.outcome} /> : null}
            {item.targetRepositoryRoot ? <Field label="Target Repository Root" value={item.targetRepositoryRoot} /> : null}
            {item.expectedArtifact ? <Field label="Expected Artifact" value={item.expectedArtifact} /> : null}
            <Field label="Related Action" value={item.actionTitle ?? item.workItemTitle ?? item.actionId ?? item.workItemId ?? "None"} />
            <Field label="Related Artifact" value={item.relatedArtifactPath ?? item.relatedArtifactTitle ?? "None"} />
            {item.finalArtifactPath ? <Field label="Final Artifact" value={item.finalArtifactPath} /> : null}
            {item.validationPath ? <Field label="Validation" value={item.validationPath} /> : null}
            {item.safetyBoundaries.length > 0 ? <Field label="Safety Boundaries" value={item.safetyBoundaries.join(" · ")} /> : null}
            {item.responsibility ? <Field label="Responsibility" value={labelStatus(item.responsibility)} /> : null}
            <Field label="Next Action" value={item.nextAction} />
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            {item.primaryActions.map((action) => {
              if (action.reviewAction) {
                const pending = pendingAction === action.reviewAction;
                return (
                  <button
                    key={action.label}
                    type="button"
                    disabled={!onReviewAction || Boolean(pendingAction)}
                    onClick={() => chooseAction(action)}
                    className={`min-h-10 rounded-md border px-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${reviewActionClass(action.reviewAction)}`}
                  >
                    {pending ? "Working..." : action.label}
                  </button>
                );
              }

              if (action.href) {
                if (confirmActions) {
                  return (
                    <button
                      key={action.label}
                      type="button"
                      onClick={() => chooseAction(action)}
                      className="inline-flex min-h-10 items-center rounded-md border border-steel/30 bg-steel/10 px-3 text-sm font-semibold text-steel transition hover:border-steel"
                    >
                      {action.label}
                    </button>
                  );
                }
                return (
                  <a
                    key={action.label}
                    href={action.href}
                    className="inline-flex min-h-10 items-center rounded-md border border-steel/30 bg-steel/10 px-3 text-sm font-semibold text-steel transition hover:border-steel"
                  >
                    {action.label}
                  </a>
                );
              }

              return action.command && confirmActions ? (
                <button
                  key={action.label}
                  type="button"
                  onClick={() => chooseAction(action)}
                  className="min-h-10 rounded-md border border-moss/30 bg-moss/10 px-3 text-sm font-semibold text-moss transition hover:border-moss"
                >
                  {action.label}
                </button>
              ) : action.command ? (
                <code
                  key={action.label}
                  className="min-w-0 break-all rounded-md border border-line bg-canvas px-3 py-2 text-xs text-muted"
                >
                  {action.label}: {action.command}
                </code>
              ) : null;
            })}
          </div>
          {confirmingAction ? (
            <AttentionActionConfirmation
              item={item}
              action={confirmingAction}
              onConfirm={confirmAttentionAction}
              onCancel={() => setConfirmingAction(null)}
            />
          ) : null}
          {actionReceipt ? <AttentionActionReceipt item={item} action={actionReceipt} /> : null}
          <div className="mt-3">
            <ActionAdvice
              target={composeAdviceTarget([
                ["Attention", item.reason],
                ["Project", item.projectName],
                ["Action", item.actionTitle ?? item.workItemTitle],
                ["Interpretation", item.interpretation],
                ["Outcome", item.outcome],
                ["Expected Artifact", item.expectedArtifact],
                ["Next Action", item.nextAction]
              ])}
            />
          </div>
        </div>
      </div>
    </article>
  );
}

interface AttentionActionEffect {
  immediate: string;
  unlocks: string;
  remainsBlocked: string;
  effects: string;
}

function attentionActionEffect(
  item: DashboardAttentionItem,
  action: DashboardAttentionItem["primaryActions"][number]
): AttentionActionEffect {
  if (item.kind === "codex_packet" && action.command) {
    return {
      immediate: "Reveals the exact guarded command for this prepared packet.",
      unlocks: "Running that command can start the prepared coding-agent work.",
      remainsBlocked: "The packet stays pending until the command is executed successfully; merge, deployment, credentials, and release keep their own gates.",
      effects: "Confirming here records no Decision, starts no Run, and causes no external effect."
    };
  }

  if (item.kind === "run") {
    return {
      immediate: "Prepares a link to the Run's durable detail record.",
      unlocks: "That record exposes the failure or review evidence needed to decide the next step.",
      remainsBlocked: `The Run remains ${item.statusLabel}; resolving it still requires the Decision or repair named in its record.`,
      effects: "Confirming here records no Decision, retries no Run, and causes no external effect."
    };
  }

  return {
    immediate: action.href ? `Prepares the ${action.label} link.` : `Prepares the ${action.label} handoff.`,
    unlocks: "The linked evidence becomes available for operator review.",
    remainsBlocked: item.nextAction,
    effects: "Confirming here records no Decision, starts no Run, and causes no external effect."
  };
}

function AttentionActionConfirmation({
  item,
  action,
  onConfirm,
  onCancel
}: {
  item: DashboardAttentionItem;
  action: DashboardAttentionItem["primaryActions"][number];
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const effect = attentionActionEffect(item, action);
  return (
    <div className="mt-3 rounded-md border border-steel/30 bg-steel/5 p-3">
      <p className="text-sm font-semibold text-ink">Before “{action.label}”</p>
      <dl className="mt-2 grid gap-2 text-xs leading-5">
        <Field label="Immediate consequence" value={effect.immediate} />
        <Field label="What this unlocks" value={effect.unlocks} />
        <Field label="What remains blocked" value={effect.remainsBlocked} />
        <Field label="Run or external effect" value={effect.effects} />
      </dl>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onConfirm}
          className="min-h-10 rounded-md border border-moss/30 bg-moss/10 px-3 text-sm font-semibold text-moss transition hover:border-moss"
        >
          Confirm: {action.label}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="min-h-10 rounded-md border border-line bg-canvas px-3 text-sm font-semibold text-muted transition hover:border-steel"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function AttentionActionReceipt({
  item,
  action
}: {
  item: DashboardAttentionItem;
  action: DashboardAttentionItem["primaryActions"][number];
}) {
  const recordLabel = item.kind === "run" ? `Run ${item.relatedRunId ?? item.id}` : `Packet ${item.relatedCodexInvocationId ?? item.id}`;
  return (
    <div className="mt-3 rounded-md border border-moss/30 bg-moss/10 p-3 text-sm text-moss" aria-live="polite">
      <p className="text-xs font-semibold uppercase tracking-wide">Receipt · {recordLabel}</p>
      <p className="mt-1 font-medium leading-5">
        “{action.label}” confirmed. No Decision was recorded and no Arcadia state changed.
      </p>
      {action.href ? (
        <a
          href={action.href}
          className="mt-3 inline-flex min-h-10 items-center rounded-md border border-moss/30 bg-panel px-3 text-sm font-semibold text-moss transition hover:border-moss"
        >
          Continue: {action.label}
        </a>
      ) : null}
      {action.command ? (
        <div className="mt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-moss/80">Next command</p>
          <code className="mt-1 block min-w-0 break-all rounded-md border border-moss/20 bg-canvas px-3 py-2 text-xs text-ink">
            {action.command}
          </code>
        </div>
      ) : null}
      <p className="mt-2 text-xs leading-5 text-moss/80">Next: {item.nextAction}</p>
    </div>
  );
}

type ReviewOutcome =
  | { kind: "action"; action: "approve" | "reject" | "defer" | "reassess" | "flag_agent" }
  | { kind: "option"; option: string }
  | { kind: "execute" };

/** The resolved intent of a build-packet approval; it is approved without executing (the Session is launched separately). */
const BUILD_PACKET_REVIEW_INTENT = "CodexBuildPacketApproval";

/** True for a build-packet Decision: the only approval the dashboard may send for it is packet-only (`noExecute`). */
export function isPacketOnlyApproval(item: Pick<DashboardReviewItem, "resolvedIntent">): boolean {
  return item.resolvedIntent === BUILD_PACKET_REVIEW_INTENT;
}

function outcomeLabel(outcome: ReviewOutcome, isPlanning: boolean, isAcceptance: boolean, isPacket = false): string {
  if (outcome.kind === "execute") {
    return isAcceptance ? "Accept Plan" : isPlanning ? "Approve & Run" : "Approve & Execute";
  }

  if (outcome.kind === "option") {
    return outcome.option;
  }

  if (outcome.action === "approve") {
    return isPacket ? "Approve packet only" : isAcceptance ? "Accept Plan" : isPlanning ? "Approve & Run" : "Approve";
  }

  if (outcome.action === "reassess") {
    return "Reassess";
  }

  if (outcome.action === "flag_agent") {
    return "Flag for agent review";
  }

  return outcome.action === "reject" ? (isAcceptance ? "Send back" : "Reject") : "Defer";
}

function consequenceFor(outcome: ReviewOutcome, isPlanning: boolean, isAcceptance: boolean, isPacket = false): string {
  if (outcome.kind === "execute") {
    return isAcceptance
      ? "Marks the plan Artifact accepted and promotes it toward build. No coding-agent Run starts by itself."
      : "Starts an isolated coding-agent Run for this build Action. Merge, deploy, credentials, and other gated actions remain blocked without their own Decision.";
  }

  if (outcome.kind === "option") {
    return `Records "${outcome.option}" as the outcome of this Decision and continues accordingly.`;
  }

  if (outcome.action === "approve") {
    if (isPacket) {
      return "Approves this build packet only. No Run starts; the guarded Session is launched separately under its own approval.";
    }
    return isAcceptance
      ? "Marks the plan Artifact accepted and promotes it toward build. No coding-agent Run starts by itself."
      : isPlanning
        ? "Starts an isolated coding-agent Run for this build Action. Merge, deploy, credentials, and other gated actions remain blocked without their own Decision."
        : "Records this Decision as approved and lets Arcadia continue with its proposed next step.";
  }

  if (outcome.action === "reject") {
    return isAcceptance
      ? "Records the feedback and judged Artifact revision, preserves the plan, and reopens its planning Action for refinement. No Run starts."
      : "Records this Decision as rejected. No Run starts, and the Action needs a new plan before it can continue.";
  }

  if (outcome.action === "reassess") {
    return "Rechecks the question against the Project's authoritative active plan. Disconnected questions leave Needs you but remain preserved in history; current questions stay visible. No Run starts.";
  }

  if (outcome.action === "flag_agent") {
    return "Runs the deterministic check first, then parks a still-declared question in Agent Queue for later coding-agent review. No Run starts.";
  }

  return "Keeps this Decision open. It returns to the board only when the trigger condition is met.";
}

function canReassessPlanQuestion(item: DashboardReviewItem): boolean {
  if (item.resolvedIntent !== "ActionClarification" || !item.contextJson) {
    return false;
  }

  try {
    const context: unknown = JSON.parse(item.contextJson);
    if (!context || typeof context !== "object" || !("docRef" in context)) {
      return false;
    }
    return typeof context.docRef === "string" && /^plan\/[^?#]+\?question=[^&]+$/.test(context.docRef);
  } catch {
    return false;
  }
}

/** A Decision's lettered choices: one tap per letter, no typing. Not answerable yet shows its remedy instead. */
function DecisionMenu({
  item,
  pendingAction,
  onChoose
}: {
  item: DashboardReviewItem;
  pendingAction?: string | null;
  onChoose?: (item: DashboardReviewItem, reply: string) => void;
}) {
  const menu = item.answerMenu;
  if (!menu) return null;
  if (!menu.answerable) {
    return (
      <div role="status" className="mt-4 rounded-md border border-gold/40 bg-gold/10 p-3 text-sm leading-5 text-ink">
        <p className="font-semibold">Not answerable yet</p>
        <p className="mt-1">{menu.blocked?.message}</p>
        {menu.blocked?.pullRequestsUrl ? (
          <a href={menu.blocked.pullRequestsUrl} className="mt-2 inline-flex min-h-10 items-center rounded-md border border-steel/30 bg-steel/10 px-3 text-sm font-semibold text-steel">
            Open the pull request
          </a>
        ) : null}
      </div>
    );
  }
  return (
    <div className="mt-4 grid gap-2 rounded-md border border-steel/30 bg-steel/5 p-3">
      <p className="text-sm font-semibold text-ink">Choose one</p>
      {menu.options.map((option) => (
        <button
          key={option.letter}
          type="button"
          aria-label={`Choice ${option.letter}: ${option.label}`}
          disabled={!onChoose || Boolean(pendingAction)}
          onClick={() => onChoose?.(item, option.letter)}
          className="flex min-h-12 items-start gap-3 rounded-md border border-moss/30 bg-moss/10 px-3 py-2 text-left text-sm text-ink transition hover:border-moss disabled:cursor-not-allowed disabled:opacity-60"
        >
          <span className="font-semibold text-moss">{option.letter}</span>
          <span className="min-w-0 break-words">
            <span className="font-semibold">{option.label}</span>
            {option.recommended ? <span className="ml-2 text-xs font-semibold uppercase tracking-wide text-moss">Recommended</span> : null}
            {option.consequence ? <span className="mt-0.5 block text-xs text-muted">{option.consequence}</span> : null}
          </span>
        </button>
      ))}
    </div>
  );
}

export function ReviewCard({
  item,
  pendingAction,
  onAction,
  onApproveAndExecute,
  onResolveOption,
  onResolveReply,
  onDefer,
  onRefine,
  onReassess,
  onFlagAgent,
  rankReasons
}: {
  item: DashboardReviewItem;
  pendingAction?: string | null;
  onAction?: (item: DashboardReviewItem, action: "approve" | "reject" | "defer") => void;
  onApproveAndExecute?: (item: DashboardReviewItem) => void;
  onResolveOption?: (item: DashboardReviewItem, option: string) => void;
  onResolveReply?: (item: DashboardReviewItem, reply: string) => void;
  onDefer?: (item: DashboardReviewItem, trigger: string) => void;
  onRefine?: (item: DashboardReviewItem, feedback: string) => void;
  onReassess?: (item: DashboardReviewItem) => void;
  onFlagAgent?: (item: DashboardReviewItem) => void;
  rankReasons?: Array<{ label: string; detail: string }>;
}) {
  const [answer, setAnswer] = useState("");
  const [confirming, setConfirming] = useState<ReviewOutcome | null>(null);
  const [deferTrigger, setDeferTrigger] = useState("");
  const [refinementFeedback, setRefinementFeedback] = useState("");
  const primaryActions = ["approve", "reject", "defer"] as const;
  const isPlanning = item.resolvedIntent === "CodexPlanningRunApproval" || item.resolvedIntent === "CodexPlanningRetryApproval";
  const isAcceptance = item.resolvedIntent === "CodexPlanningArtifactAcceptance";
  const isClarification = item.resolvedIntent === "ActionClarification";
  const isPacket = isPacketOnlyApproval(item);
  const canReassess = Boolean(onReassess) && canReassessPlanQuestion(item);
  const canFlagAgent = Boolean(onFlagAgent) && canReassessPlanQuestion(item);
  const extraOptions = item.options.filter((option) => !primaryActions.includes(option as (typeof primaryActions)[number]));
  const trimmedAnswer = answer.trim();

  function startConfirm(outcome: ReviewOutcome) {
    setDeferTrigger("");
    setRefinementFeedback("");
    setConfirming(outcome);
  }

  function cancelConfirm() {
    setConfirming(null);
    setDeferTrigger("");
    setRefinementFeedback("");
  }

  function confirmOutcome() {
    if (!confirming) {
      return;
    }
    if (confirming.kind === "execute") {
      onApproveAndExecute?.(item);
    } else if (confirming.kind === "option") {
      onResolveOption?.(item, confirming.option);
    } else if (confirming.action === "reassess") {
      onReassess?.(item);
    } else if (confirming.action === "flag_agent") {
      onFlagAgent?.(item);
    } else if (confirming.action === "defer") {
      const trigger = deferTrigger.trim();
      if (!trigger) {
        return;
      }
      if (onDefer) {
        onDefer(item, trigger);
      } else {
        onAction?.(item, "defer");
      }
    } else if (confirming.action === "reject" && isAcceptance) {
      const feedback = refinementFeedback.trim();
      if (!feedback) {
        return;
      }
      onRefine?.(item, feedback);
    } else {
      onAction?.(item, confirming.action);
    }
    setConfirming(null);
  }

  const confirmDisabled = Boolean(pendingAction) || (
    confirming?.kind === "action" && (
      (confirming.action === "defer" && !deferTrigger.trim()) ||
      (confirming.action === "reject" && isAcceptance && !refinementFeedback.trim())
    )
  );

  return (
    <article className="min-w-0 rounded-md border border-line bg-panel p-4 shadow-soft">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words text-base font-semibold leading-6">Decision {item.displayId || item.id}</h3>
          <p className="mt-1 break-words text-sm text-muted">{item.project ?? "Unassigned"}</p>
        </div>
        <StatusBadge status={item.status} label={item.statusLabel} />
      </div>
      {rankReasons?.length ? (
        <ul className="mt-3 grid gap-1 rounded-md border border-line bg-canvas/60 p-3 text-xs">
          {rankReasons.map((reason) => (
            <li key={reason.label} className="flex gap-2">
              <span className="shrink-0 font-semibold uppercase tracking-wide text-muted">{reason.label}</span>
              <span className="text-ink/80">{reason.detail}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {isAcceptance && item.planningArtifact ? <PlanningArtifactOverview plan={item.planningArtifact} itemId={item.id} /> : null}
      <dl className="mt-4 grid gap-3 text-sm">
        <Field label="Category" value={item.category} />
        <Field label="Original Request" value={item.sourceInput} />
        <Field
          label={isClarification ? "Question to answer" : item.missingFields.length > 0 ? "Missing Fields" : "Blocking Question"}
          value={isClarification ? item.decisionNeeded : item.missingFields.length > 0 ? item.missingFields.join(", ") : item.decisionNeeded}
        />
        <TruncatedField
          label="Proposed Action"
          value={item.proposedAction || item.recommendation || "None"}
          enrichment={{ kind: "review.proposed-action.headline" }}
        />
        {!isClarification ? <Field label="Choices" value={item.options.join(", ")} /> : null}
        <Field label="Created" value={`${formatDateTime(item.createdAt)} · ${item.statusLabel}`} />
      </dl>
      {isClarification && item.answerMenu ? (
        <DecisionMenu item={item} pendingAction={pendingAction} onChoose={onResolveReply} />
      ) : null}
      {isClarification && !item.answerMenu ? (
        <form
          className="mt-4 rounded-md border border-steel/30 bg-steel/5 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (trimmedAnswer && onResolveReply && !pendingAction) {
              onResolveReply(item, trimmedAnswer);
            }
          }}
        >
          <label htmlFor={`decision-answer-${item.id}`} className="text-sm font-semibold text-ink">
            Your answer
          </label>
          <p className="mt-1 text-xs leading-5 text-muted">
            Answer in your own words. Arcadia will record it against this Decision and immediately continue clarification.
          </p>
          <textarea
            id={`decision-answer-${item.id}`}
            value={answer}
            onChange={(event) => setAnswer(event.target.value)}
            rows={4}
            autoComplete="off"
            placeholder="Type the information Arcadia asked for…"
            disabled={Boolean(pendingAction)}
            className="mt-3 w-full resize-y rounded-md border border-line bg-canvas px-3 py-2 text-sm leading-5 text-ink outline-none transition placeholder:text-muted/70 focus:border-steel disabled:cursor-not-allowed disabled:opacity-60"
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={!onResolveReply || !trimmedAnswer || Boolean(pendingAction)}
              className="min-h-10 rounded-md border border-moss/30 bg-moss/10 px-3 text-sm font-semibold text-moss transition hover:border-moss disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pendingAction?.startsWith("resolve:") ? "Continuing…" : "Answer & continue"}
            </button>
            <span className="text-xs text-muted">This records information; it does not approve execution.</span>
          </div>
          <div className="mt-3 border-t border-line pt-3">
            <ActionAdvice
              target={composeAdviceTarget([
                ["Project", item.project],
                ["Original request", item.sourceInput],
                ["Question", item.decisionNeeded],
                ["Recommendation", item.recommendation],
                ["Proposed Action", item.proposedAction]
              ])}
              label="Get help answering"
              onUse={(draft) => setAnswer(draft)}
              useLabel="Use as draft answer"
            />
          </div>
        </form>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-2">
        {item.promptPath ? (
          <a href={dashboardFileHref(item.promptPath)} className="inline-flex min-h-10 items-center rounded-md border border-steel/30 bg-steel/10 px-3 text-sm font-semibold text-steel">
            View Packet
          </a>
        ) : null}
        {item.resolvedIntent === "CodexPlanningArtifactAcceptance" && item.artifactPath ? (
          <a href={dashboardFileHref(item.artifactPath)} className="inline-flex min-h-10 items-center rounded-md border border-steel/30 bg-steel/10 px-3 text-sm font-semibold text-steel">
            View Plan
          </a>
        ) : null}
        {item.validationPath && item.resolvedIntent !== "CodexPlanningRunApproval" ? (
          <a href={dashboardFileHref(item.validationPath)} className="inline-flex min-h-10 items-center rounded-md border border-steel/30 bg-steel/10 px-3 text-sm font-semibold text-steel">
            View Validation
          </a>
        ) : null}
        {!isClarification && !isPacket && onApproveAndExecute ? (
          <button
            type="button"
            onClick={() => startConfirm({ kind: "execute" })}
            disabled={Boolean(pendingAction)}
            className="inline-flex min-h-10 items-center gap-2 rounded-md border border-moss/30 bg-moss/10 px-3 text-sm font-semibold text-moss transition hover:border-moss disabled:cursor-not-allowed disabled:opacity-60"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            {pendingAction === "approve-execute" ? "Working…" : outcomeLabel({ kind: "execute" }, isPlanning, isAcceptance)}
          </button>
        ) : null}
        {canReassess ? (
          <button
            type="button"
            onClick={() => startConfirm({ kind: "action", action: "reassess" })}
            disabled={Boolean(pendingAction)}
            className="min-h-10 rounded-md border border-steel/30 bg-steel/10 px-3 text-sm font-semibold text-steel transition hover:border-steel disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pendingAction === "reassess" ? "Checking…" : "Reassess"}
          </button>
        ) : null}
        {canFlagAgent ? (
          <button
            type="button"
            onClick={() => startConfirm({ kind: "action", action: "flag_agent" })}
            disabled={Boolean(pendingAction)}
            className="min-h-10 rounded-md border border-gold/40 bg-gold/10 px-3 text-sm font-semibold text-gold transition hover:border-gold disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pendingAction === "flag_agent" ? "Flagging…" : "Flag for agent review"}
          </button>
        ) : null}
        {primaryActions.filter((action) =>
          isClarification
            ? action === "reject" || action === "defer"
            : action !== "approve" || isPacket || !onApproveAndExecute
        ).map((action) => {
          const pending = pendingAction === action;
          const disabled = Boolean(pendingAction);
          return (
            <button
              key={action}
              type="button"
              onClick={() => startConfirm({ kind: "action", action })}
              disabled={!onAction || disabled}
              className={`min-h-10 rounded-md border px-3 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${reviewActionClass(action)}`}
            >
              {pending ? "Working..." : outcomeLabel({ kind: "action", action }, isPlanning, isAcceptance, isPacket)}
            </button>
          );
        })}
        {!isClarification ? extraOptions.map((option) => {
          const pending = pendingAction === `resolve:${option}`;
          return (
            <button
              key={option}
              type="button"
              onClick={() => startConfirm({ kind: "option", option })}
              disabled={!onResolveOption || Boolean(pendingAction)}
              className="min-h-10 rounded-md border border-steel/30 bg-steel/10 px-3 text-sm font-semibold text-steel transition hover:border-steel disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pending ? "Working..." : option}
            </button>
          );
        }) : null}
      </div>
      {confirming ? (
        <div className="mt-3 rounded-md border border-steel/30 bg-steel/5 p-3">
          <p className="text-sm leading-5 text-ink">
            <span className="font-semibold">This will: </span>
            {consequenceFor(confirming, isPlanning, isAcceptance, isPacket)}
          </p>
          {confirming.kind === "action" && confirming.action === "defer" ? (
            <div className="mt-3">
              <label htmlFor={`defer-trigger-${item.id}`} className="text-xs font-semibold uppercase tracking-wide text-muted">
                Trigger condition
              </label>
              <input
                id={`defer-trigger-${item.id}`}
                type="text"
                value={deferTrigger}
                onChange={(event) => setDeferTrigger(event.target.value)}
                placeholder="e.g. When a second project needs this capability"
                disabled={Boolean(pendingAction)}
                className="mt-1 w-full rounded-md border border-line bg-canvas px-3 py-2 text-sm leading-5 text-ink outline-none transition placeholder:text-muted/70 focus:border-steel disabled:cursor-not-allowed disabled:opacity-60"
              />
              <p className="mt-1 text-xs text-muted">A deferral with no named trigger is refused.</p>
            </div>
          ) : null}
          {confirming.kind === "action" && confirming.action === "reject" && isAcceptance ? (
            <div className="mt-3">
              <label htmlFor={`refinement-feedback-${item.id}`} className="text-xs font-semibold uppercase tracking-wide text-muted">
                What needs refinement?
              </label>
              <textarea
                id={`refinement-feedback-${item.id}`}
                value={refinementFeedback}
                onChange={(event) => setRefinementFeedback(event.target.value)}
                rows={4}
                placeholder="Name what was unclear or what the next plan revision must change…"
                disabled={Boolean(pendingAction)}
                className="mt-1 w-full resize-y rounded-md border border-line bg-canvas px-3 py-2 text-sm leading-5 text-ink outline-none transition placeholder:text-muted/70 focus:border-steel disabled:cursor-not-allowed disabled:opacity-60"
              />
              <p className="mt-1 text-xs text-muted">The feedback is recorded on this Decision; the current Artifact remains available.</p>
            </div>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={confirmOutcome}
              disabled={confirmDisabled}
              className="min-h-10 rounded-md border border-moss/30 bg-moss/10 px-3 text-sm font-semibold text-moss transition hover:border-moss disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pendingAction ? "Working..." : `Confirm: ${outcomeLabel(confirming, isPlanning, isAcceptance, isPacket)}`}
            </button>
            <button
              type="button"
              onClick={cancelConfirm}
              disabled={Boolean(pendingAction)}
              className="min-h-10 rounded-md border border-line bg-canvas px-3 text-sm font-semibold text-muted transition hover:border-steel disabled:cursor-not-allowed disabled:opacity-60"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </article>
  );
}

function PlanningArtifactOverview({
  plan,
  itemId
}: {
  plan: NonNullable<DashboardReviewItem["planningArtifact"]>;
  itemId: string;
}) {
  const headingId = `prepared-plan-heading-${itemId}`;
  return (
    <section className="mt-4 min-w-0 rounded-md border border-steel/30 bg-steel/5 p-4" aria-labelledby={headingId}>
      <p className="text-xs font-semibold uppercase tracking-wide text-steel">Prepared plan</p>
      <h4 id={headingId} className="mt-1 break-words text-lg font-semibold leading-6 text-ink">{plan.title}</h4>
      <dl className="mt-4 grid min-w-0 gap-3 text-sm sm:grid-cols-2">
        <Field label="Original idea" value={plan.idea} />
        <Field label="Milestone" value={plan.milestone ?? "Not declared"} />
        <Field label="Token Impact" value={plan.tokenImpact} />
        <Field label="Repository" value={plan.repository} />
      </dl>
      <div className="mt-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Proposed Actions</p>
        <ol className="mt-2 grid gap-2 pl-5 text-sm leading-5 text-ink">
          {plan.proposedActions.map((action, index) => <li key={`${index}:${action}`} className="list-decimal break-words">{action}</li>)}
        </ol>
      </div>
      <div className="mt-4 rounded-md border border-line bg-canvas/70 p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Token Budget</p>
        <p className="mt-1 break-words text-sm leading-5 text-ink/80">{plan.tokenBudget}</p>
      </div>
      <p className="mt-3 break-all text-[11px] text-muted">Judged revision: sha256:{plan.artifactSha256}</p>
    </section>
  );
}

export function BackBurnerCard({
  item,
  pendingAction,
  onPromote,
  onArchive
}: {
  item: DashboardBackBurnerItem;
  pendingAction?: string | null;
  onPromote?: (item: DashboardBackBurnerItem) => void;
  onArchive?: (item: DashboardBackBurnerItem) => void;
}) {
  return (
    <article className="min-w-0 rounded-md border border-line bg-panel p-4 shadow-soft">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words text-base font-semibold leading-6">{item.classification}</h3>
          <p className="mt-1 break-words text-sm text-muted">{item.ingressSource}</p>
        </div>
        <StatusBadge status={item.status} label={item.statusLabel} />
      </div>
      <dl className="mt-4 grid gap-3 text-sm">
        <Field label="Original Input" value={item.originalInput} />
        <Field label="Reason" value={item.reason} />
        <Field
          label="Surface"
          value={item.surfaceWarning ?? (item.surfaceFired ? "Condition fired" : "Waiting")}
        />
        <Field label="Suggested Next Step" value={item.suggestedNextStep ?? "None"} />
        <Field label="Captured" value={formatDateTime(item.createdAt)} />
      </dl>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          title="Promote to Action"
          aria-label="Promote to Action"
          onClick={() => onPromote?.(item)}
          disabled={!onPromote || Boolean(pendingAction)}
          className="inline-flex min-h-10 items-center gap-2 rounded-md border border-moss/30 bg-moss/10 px-3 text-sm font-semibold text-moss transition hover:border-moss disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          {pendingAction === "promote" ? "Working..." : "Promote"}
        </button>
        <button
          type="button"
          title="Archive"
          aria-label="Archive"
          onClick={() => onArchive?.(item)}
          disabled={!onArchive || Boolean(pendingAction)}
          className="inline-flex min-h-10 items-center gap-2 rounded-md border border-steel/30 bg-steel/10 px-3 text-sm font-semibold text-steel transition hover:border-steel disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Archive className="h-4 w-4" aria-hidden="true" />
          {pendingAction === "archive" ? "Working..." : "Archive"}
        </button>
      </div>
    </article>
  );
}

export function BloggingPanel({ blogging }: { blogging: DashboardBloggingSnapshot }) {
  return (
    <div className="grid min-w-0 gap-3">
      {blogging.sites.length === 0 ? (
        <EmptyState text="No blog sites configured." />
      ) : (
        <div className="grid min-w-0 gap-3 md:grid-cols-2">
          {blogging.sites.slice(0, 4).map((site) => (
            <article key={site.id} className="min-w-0 rounded-md border border-line bg-panel p-4 shadow-soft">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="break-words text-base font-semibold leading-6">{site.name}</h3>
                  <p className="mt-1 break-words text-sm text-muted">{site.projectName}</p>
                </div>
                <StatusBadge status={site.status} label={site.statusLabel} />
              </div>
              <dl className="mt-4 grid gap-3 text-sm">
                <Field label="Stream" value={site.streamKey} />
                <Field label="Next Scheduled" value={site.nextScheduledTitle ?? "None"} />
        <Field label="Needs Decision" value={String(site.draftsNeedingReview)} />
                <Field label="Ideas" value={String(site.ideasCount)} />
                <Field label="Posts" value={String(site.postsCount)} />
                <Field label="Latest Artifact" value={site.latestArtifactPath ?? "None"} />
              </dl>
            </article>
          ))}
        </div>
      )}
      {blogging.reviewItems.length > 0 ? (
        <div className="grid min-w-0 gap-3">
          {blogging.reviewItems.slice(0, 4).map((item) => (
            <div key={`${item.kind}:${item.id}`} className="flex min-w-0 items-start gap-3 rounded-md border border-line bg-panel p-3 shadow-soft">
              <BookOpenText className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">{item.title}</div>
                <div className="mt-1 truncate text-xs text-muted">
                  {item.siteName} · {item.reviewSlug ?? item.reviewItemId}
                </div>
                {item.artifactPath ? <div className="mt-1 truncate font-mono text-xs text-muted">{item.artifactPath}</div> : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function RebusterPanel({ rebuster }: { rebuster: DashboardRebusterSnapshot }) {
  return (
    <div className="grid min-w-0 gap-3">
      <article className="min-w-0 rounded-md border border-line bg-panel p-4 shadow-soft">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="break-words text-base font-semibold leading-6">
              {rebuster.connection.projectName ?? "Rebuster Studio"}
            </h3>
            <p className="mt-1 break-words text-sm text-muted">{rebuster.status.summary}</p>
          </div>
          <StatusBadge status={rebuster.connection.status} label={rebuster.connection.statusLabel} />
        </div>
        <dl className="mt-4 grid gap-3 text-sm">
          <Field label="Repository" value={rebuster.connection.repoPath ?? "Not configured"} />
          <Field label="Dashboard" value={rebuster.connection.dashboardUrl ?? "Not configured"} />
          <Field label="Open Decisions" value={String(rebuster.status.openDecisionCount)} />
          <Field label="Recent Events" value={String(rebuster.status.recentEventCount)} />
          <Field label="Last Sync" value={rebuster.connection.lastSyncAt ?? "Never"} />
        </dl>
      </article>
      {rebuster.decisions.length > 0 ? (
        <div className="grid min-w-0 gap-3">
          {rebuster.decisions.slice(0, 4).map((decision) => (
            <div key={decision.id} className="flex min-w-0 items-start gap-3 rounded-md border border-line bg-panel p-3 shadow-soft">
              <Radio className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">{decision.answer}</div>
                <div className="mt-1 truncate text-xs text-muted">
                  {decision.reviewSlug ?? decision.reviewItemId} · {decision.statusLabel}
                </div>
                <div className="mt-1 truncate text-xs text-muted">{decision.summary}</div>
                <a
                  href={decision.rebusterUrl}
                  className="mt-2 inline-flex min-h-9 items-center rounded-md border border-steel/30 bg-steel/10 px-3 text-xs font-semibold text-steel transition hover:border-steel"
                >
                  Open Rebuster
                </a>
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {rebuster.recentEvents.length > 0 ? (
        <div className="grid min-w-0 gap-3">
          {rebuster.recentEvents.slice(0, 4).map((event) => (
            <div key={event.id} className="flex min-w-0 items-start gap-3 rounded-md border border-line bg-panel p-3 shadow-soft">
              <History className="mt-0.5 h-4 w-4 shrink-0 text-steel" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">{event.answer}</div>
                <div className="mt-1 truncate text-xs text-muted">
                  {event.eventLabel} · {event.statusLabel}
                </div>
                <div className="mt-1 truncate text-xs text-muted">{event.summary}</div>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function RunCard({ run }: { run: DashboardRun }) {
  return (
    <article className="min-w-0 rounded-md border border-line bg-panel p-4 shadow-soft">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold leading-6">
            <Link href={`/runs/${encodeURIComponent(run.id)}`} className="transition hover:text-steel">
              {run.workItemTitle}
            </Link>
          </h3>
          <p className="mt-1 font-mono text-xs text-muted">{run.id}</p>
        </div>
        <StatusBadge status={run.status} label={run.statusLabel} />
      </div>
      <dl className="mt-4 grid gap-3 text-sm">
        <Field label="Project" value={run.projectName ?? "Unassigned"} />
        <Field label="Current Step" value={run.currentStep ?? "None"} />
        <Field label="Latest Message" value={run.latestMessage} />
        <Field label="Started" value={formatDateTime(run.startedAt)} />
        <Field label="Updated" value={formatDateTime(run.updatedAt)} />
        <Field label="Completed" value={run.completedAt ? formatDateTime(run.completedAt) : "Running"} />
        <Field label="Mission Log" value={run.missionLogPath ?? "None"} />
        <Field
          label="Artifacts Produced"
          value={
            run.artifactsProduced.length > 0
              ? run.artifactsProduced.map((artifact) => artifact.path ?? artifact.title).join(", ")
              : "None"
          }
        />
        {run.failureReason ? <Field label="Failure Reason" value={run.failureReason} /> : null}
        {run.reviewReason ? <Field label="Decision Reason" value={run.reviewReason} /> : null}
      </dl>
    </article>
  );
}

export function SessionCard({ session }: { session: DashboardAgentSession }) {
  const isNarrowViewport = typeof window !== "undefined" && window.matchMedia?.("(max-width: 640px)").matches;
  return (
    <article className="min-w-0 rounded-md border border-line bg-panel p-4 shadow-soft">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold leading-6">
            {session.actionTitle ?? session.actionId}
          </h3>
          <p className="mt-1 font-mono text-xs text-muted">{session.id}</p>
        </div>
        <StatusBadge status={session.observedStatus} label={session.live ? "Live" : session.statusLabel} />
      </div>
      <dl className="mt-4 grid gap-3 text-sm">
        <Field label="Project" value={session.projectName ?? "Unassigned"} />
        <Field label="Packet" value={session.packetPath} />
        <Field label="Agent / Model" value={`${session.provider}${session.effort ? ` · ${session.effort}` : ""} · ${session.model}`} />
        <Field label="Host" value={session.host || "Unrecorded"} />
        <Field label="Worktree" value={session.worktreePath} />
        <Field label="Native Session Id" value={session.nativeSessionId} />
        <Field label="Lifecycle" value={session.observedStatus} />
        <Field label="Observed" value={formatDateTime(session.observedAt)} />
      </dl>
      {session.unreconciled ? (
        <div role="alert" className="mt-3 rounded-md bg-amber-50 p-2 text-xs text-amber-950">
          <p className="font-semibold">Exited, not reconciled</p>
          <p className="mt-1">
            The process ended{session.unreconciled.exitStatus === null ? "" : ` (exit code ${session.unreconciled.exitStatus})`} at {formatDateTime(session.unreconciled.since)} and the worker has not reconciled it. Run this on the host:
          </p>
          <div className="mt-2">
            <CopyCommandButton label="Reconcile" command={session.unreconciled.reconcileCommand} />
          </div>
        </div>
      ) : null}
      {session.operatorLaunch ? (
        <p className="mt-2 text-xs text-muted">
          Operator launch authorization: {session.operatorLaunch.usedAt
            ? `used (${session.operatorLaunch.outcome ?? "recorded"}; draft PR ${session.operatorLaunch.publishState})`
            : `unused, expires ${formatDateTime(session.operatorLaunch.expiresAt)}`}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <CopyCommandButton label="Reattach" command={session.reattachCommand} />
        {session.resumeCommand ? <CopyCommandButton label="Resume" command={session.resumeCommand} /> : null}
      </div>
      {session.resumeNotice ? <p className="mt-2 text-xs text-muted">{session.resumeNotice}</p> : null}
      {isNarrowViewport ? (
        <p className="mt-2 rounded-md bg-amber-50 p-2 text-xs text-amber-950">{session.phoneLimitationNotice}</p>
      ) : (
        <p className="mt-2 text-xs text-muted">{session.phoneLimitationNotice}</p>
      )}
    </article>
  );
}

function CopyCommandButton({ label, command }: { label: string; command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void copyText(command).then((outcome) => {
          setCopied(outcome === "copied");
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="rounded-md border border-line px-2 py-1 text-xs font-medium text-ink transition hover:border-steel"
      title={command}
    >
      {copied ? "Copied" : `Copy ${label}`}
    </button>
  );
}

export function ArtifactRow({ artifact }: { artifact: DashboardArtifact }) {
  return (
    <div className="flex w-full min-w-0 items-start gap-3 rounded-md border border-line bg-panel p-3 shadow-soft">
      <FileText className="mt-0.5 h-4 w-4 shrink-0 text-steel" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold">
          {artifact.path ? (
            <a href={dashboardFileHref(artifact.path)} className="transition hover:text-steel">
              {artifact.title}
            </a>
          ) : artifact.title}
        </div>
        <div className="mt-1 truncate text-xs text-muted">
          {artifact.projectName ?? "Unassigned"} · {artifact.statusLabel}
        </div>
        {artifact.path ? <div className="mt-1 break-all font-mono text-xs text-muted">{artifact.path}</div> : null}
      </div>
    </div>
  );
}

export function MilestoneRow({ milestone }: { milestone: DashboardMilestone }) {
  return (
    <div className="flex w-full min-w-0 items-start gap-3 rounded-md border border-line bg-panel p-3 shadow-soft">
      <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold">{milestone.title}</div>
        <div className="mt-1 truncate text-xs text-muted">{milestone.projectName}</div>
      </div>
    </div>
  );
}

export function SmallRunRow({ run }: { run: DashboardRun }) {
  const Icon = iconForStatus(run.status);

  return (
    <div className="flex w-full min-w-0 items-start gap-3 rounded-md border border-line bg-panel p-3 shadow-soft">
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconClass(run.status)}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold">{run.workItemTitle}</div>
        <div className="mt-1 truncate text-xs text-muted">
          {run.statusLabel} · {run.currentStep ?? "No current step"} · {formatDateTime(run.updatedAt)}
        </div>
      </div>
    </div>
  );
}

export function ActivityRow({ event }: { event: DashboardActivityEvent }) {
  return (
    <div className="flex w-full min-w-0 items-start gap-3 rounded-md border border-line bg-panel p-3 shadow-soft">
      <History className="mt-0.5 h-4 w-4 shrink-0 text-steel" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <div className="text-sm font-semibold">{event.eventLabel}</div>
          <div className="text-xs text-muted">{formatDateTime(event.occurredAt)}</div>
        </div>
        <div className="mt-1 break-words text-sm text-muted">{event.summary}</div>
        <div className="mt-1 truncate text-xs text-muted">
          {event.projectName ?? event.workItemTitle ?? event.artifactPath ?? event.reviewSlug ?? "Workspace"}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {event.reviewId ? <ActivityLink href="/review" label={event.reviewSlug ?? "Review"} /> : null}
          {event.runId ? <ActivityLink href="/runs" label={event.runId} /> : null}
          {event.workItemId ? (
            <ActivityLink href={event.projectId ? `/projects/${encodeURIComponent(event.projectId)}` : "/projects"} label="Work" />
          ) : null}
          {event.backBurnerItemId ? <ActivityLink href="/back-burner" label="Back Burner" /> : null}
          {event.artifactPath ? <ActivityLink href={event.artifactPath} label="Artifact" /> : null}
        </div>
      </div>
    </div>
  );
}

function ActivityLink({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={dashboardFileHref(href)}
      className="inline-flex min-h-8 items-center rounded-md border border-steel/30 bg-steel/10 px-2 text-xs font-semibold text-steel transition hover:border-steel"
    >
      {label}
    </a>
  );
}

export function dashboardFileHref(href: string): string {
  if (href.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(href)) {
    return href;
  }

  return `/api/file/${href.split("/").map(encodeURIComponent).join("/")}`;
}

export function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</dt>
      <dd className="mt-1 min-w-0 [overflow-wrap:anywhere] leading-5">{value}</dd>
    </div>
  );
}

const TRUNCATED_FIELD_LIMIT = 280;

function TruncatedField({
  label,
  value,
  enrichment
}: {
  label: string;
  value: string;
  enrichment?: { kind: EnrichmentKind };
}) {
  const [expanded, setExpanded] = useState(false);
  const isLong = value.length > TRUNCATED_FIELD_LIMIT;

  // Enrichment is a progressive enhancement: only requested for long values,
  // and the deterministic truncation below always stands on its own.
  const { status: enrichStatus, value: headline } = useEnrichment(
    enrichment?.kind ?? "review.proposed-action.headline",
    value,
    { enabled: Boolean(enrichment) && isLong }
  );
  const hasHeadline = Boolean(enrichment) && enrichStatus === "ready" && Boolean(headline);
  const isSummarizing = Boolean(enrichment) && isLong && enrichStatus === "pending";

  const truncated = expanded || !isLong ? value : `${value.slice(0, TRUNCATED_FIELD_LIMIT)}…`;

  return (
    <div>
      <dt className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
        {label}
        {isSummarizing ? (
          <span className="inline-flex items-center gap-1 text-[10px] font-medium normal-case tracking-normal text-steel/70">
            <Sparkles className="h-3 w-3 animate-pulse" aria-hidden="true" />
            summarizing…
          </span>
        ) : null}
      </dt>
      <dd className="mt-1 min-w-0 [overflow-wrap:anywhere] leading-5">
        {hasHeadline && !expanded ? (
          <span className="flex items-start gap-1.5">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-steel" aria-hidden="true" />
            <span>{headline}</span>
          </span>
        ) : (
          truncated
        )}
        {isLong ? (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="ml-2 inline text-xs font-semibold text-steel underline underline-offset-2"
          >
            {expanded ? "Show less" : hasHeadline ? "Show full report" : "Show more"}
          </button>
        ) : null}
      </dd>
    </div>
  );
}

/**
 * Builds the labeled, newline-joined context string handed to the AI advice
 * affordance, dropping any empty fields so the model only sees real signal.
 */
export function composeAdviceTarget(lines: Array<[string, string | null | undefined]>): string {
  return lines
    .filter((entry): entry is [string, string] => Boolean(entry[1] && entry[1].trim().length > 0))
    .map(([label, value]) => `${label}: ${value.trim()}`)
    .join("\n");
}

export function formatDateTime(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(value));
}

function statusClass(status: string): string {
  if (status === "active" || status === "completed" || status === "ready" || status === "published") {
    return "border-moss/30 bg-moss/10 text-moss";
  }

  if (status === "open") {
    return "border-clay/30 bg-clay/10 text-clay";
  }

  if (status === "paused" || status === "drafted" || status === "planned" || status === "running" || status === "deferred") {
    return "border-gold/30 bg-gold/10 text-gold";
  }

  if (isRequiresReviewStatus(status) || status === "failed" || status === "blocked" || status === "stalled") {
    return "border-clay/30 bg-clay/10 text-clay";
  }

  return "border-line bg-canvas text-muted";
}

export function reviewActionClass(action: "approve" | "reject" | "defer"): string {
  if (action === "approve") {
    return "border-moss/30 bg-moss/10 text-moss hover:border-moss";
  }

  if (action === "reject") {
    return "border-clay/30 bg-clay/10 text-clay hover:border-clay";
  }

  return "border-gold/30 bg-gold/10 text-gold hover:border-gold";
}

function iconForStatus(status: string) {
  if (status === "completed") {
    return CheckCircle2;
  }

  if (status === "failed") {
    return AlertTriangle;
  }

  if (isRequiresReviewStatus(status)) {
    return Radio;
  }

  if (status === "running") {
    return Clock3;
  }

  if (status === "paused") {
    return PauseCircle;
  }

  if (status === "archived") {
    return Archive;
  }

  return Circle;
}

function iconClass(status: string): string {
  if (status === "completed") {
    return "text-moss";
  }

  if (status === "failed" || isRequiresReviewStatus(status)) {
    return "text-clay";
  }

  if (status === "running") {
    return "text-gold";
  }

  return "text-muted";
}

function isRequiresReviewStatus(value: string | null | undefined): boolean {
  return value === "requires_review";
}

function labelAttentionKind(kind: DashboardAttentionItem["kind"]): string {
  if (kind === "codex_packet") {
    return "Codex Packet";
  }

  if (kind === "blocked_work") {
    return "Blocked Work";
  }

  return labelStatus(kind);
}

function labelStatus(status: string): string {
  return status
    .split("_")
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join(" ");
}
