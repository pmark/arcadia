import { isReleaseAsk } from "./plain.js";
import { personaName } from "./personas.js";
import { outageKey, readOutageReleases, readProductHealth, type ProductProblem } from "./productHealth.js";
import { readReleaseChecks } from "./releases.js";
import type { LoopStore } from "./store.js";
import type { DecisionCard, LoopTask } from "./types.js";

export interface RecoveryEvidence {
  record: string;
  at: string;
  detail: string;
  task?: string;
  card?: string;
}

export interface ProductRecovery {
  id: string;
  project: string;
  title: string;
  channel: string | null;
  status: "open" | "recovered" | "false-alarm";
  harm: RecoveryEvidence;
  reproduction: RecoveryEvidence | null;
  tests: RecoveryEvidence[];
  approvals: RecoveryEvidence[];
  release: RecoveryEvidence | null;
  releaseCheck: RecoveryEvidence | null;
  customers: RecoveryEvidence[];
  investigation?: string;
  next: { owner: string; investigation: string } | null;
  workReference: string | null;
}

function approval(card: DecisionCard): boolean {
  return card.kind === "needs-you" && (card.questionKey.startsWith("host-deploy:") || isReleaseAsk(card.plain));
}

/** Read-only projection. A case is one health episode (or its retained alert when that episode is missing). */
export function productRecoveries(store: LoopStore, scope?: string): ProductRecovery[] | null {
  const inScope = (project: string) => scope === undefined || scope === project;
  const cards = store.readCards().cards.filter((card) => inScope(card.project));
  const alerts = new Map(cards.filter((card) => card.kind === "product-outage").map((card) => [card.questionKey, card]));
  let problems: ProductProblem[];
  try { problems = readProductHealth(store.stateDir).problems.filter(({ project }) => inScope(project)); }
  catch { return null; }
  const releases = readOutageReleases(store.stateDir) ?? [];
  const releaseChecks = readReleaseChecks(store.stateDir);
  const names = store.readConfig().personaNames ?? {};
  const projectRecords = new Map<string, ReturnType<LoopStore["readProject"]>>();

  function build(problem: ProductProblem | undefined, alert: DecisionCard | undefined, id: string): ProductRecovery {
    const project = problem?.project ?? alert!.project;
    if (!projectRecords.has(project)) {
      try { projectRecords.set(project, store.readProject(project)); }
      catch { projectRecords.set(project, null); }
    }
    const data = projectRecords.get(project);
    const channel = problem?.channel ?? null;
    const since = problem?.firstSeenAt ?? alert?.outageSince ?? alert!.createdAt;
    const watchedAgain = !!problem?.endedAt && !problem.endedReason;
    const falseAlarm = problem?.endedReason === "never-live" && !!problem.endedAt;
    const end = problem?.endedAt;
    const during = (at: string) => Date.parse(at) >= Date.parse(since) && (!end || Date.parse(at) <= Date.parse(end));
    const workReference = alert ? `[outage:${alert.id}]` : null;
    const tasks = (data?.tasks ?? []).filter((task) => task.id === alert?.taskId || (workReference && task.title.includes(workReference)));
    const taskIds = new Set(tasks.map(({ id }) => id));
    const release = channel && releases.filter((entry) => entry.project === project && entry.channel === channel
      && (entry.kind === "release" || entry.kind === "rollback") && !entry.addedLater
      && during(entry.firstUsableAt ?? entry.recordedAt))
      .sort((a, b) => Date.parse(b.firstUsableAt ?? b.recordedAt) - Date.parse(a.firstUsableAt ?? a.recordedAt))[0];
    const releasedAt = release ? release.firstUsableAt ?? release.recordedAt : null;
    const proofFrom = problem?.endedReason === "watch-removed" ? problem.endedAt ?? since : releasedAt ?? since;
    const check = channel ? releaseChecks[`${project} ${channel}`] : undefined;
    const checks = (task: LoopTask, prefix: string) => task.acceptance.filter((criterion) => criterion.startsWith(prefix));
    function reported(task: LoopTask, criterion: string, after: string) {
      return task.attempts.flatMap((attempt) => {
        const result = attempt.report?.checks?.find((check) => check.criterion === criterion);
        return result && attempt.endedAt && Date.parse(attempt.endedAt) >= Date.parse(after) ? [{ attempt, result, at: attempt.endedAt }] : [];
      }).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
    }
    const evidenceFor = (task: LoopTask, row: NonNullable<ReturnType<typeof reported>>): RecoveryEvidence => ({
      record: `Attempt ${row.attempt.id}`, at: row.at, task: task.id,
      detail: `${row.result.criterion} — ${row.result.met === "yes" ? "Confirmed" : row.result.met === "partly" ? "Partly confirmed" : "Open"}. ${row.result.evidence}`
    });
    const tests = tasks.flatMap((task) => checks(task, "Tests:").flatMap((criterion) => {
      const row = reported(task, criterion, since);
      return row ? [evidenceFor(task, row)] : [];
    }));
    const customerRows = tasks.flatMap((task) => checks(task, "Customers:").map((criterion) => ({
      task, criterion, row: reported(task, criterion, proofFrom)
    })));
    const unproven = customerRows.find(({ row }) => row?.result.met !== "yes" || !row.result.evidence.trim());
    const customers = customerRows.flatMap(({ task, row }) => row ? [evidenceFor(task, row)] : []);
    if (problem?.endedAt) {
      const detail = falseAlarm ? "The App Store check found that the app had never been listed. The alert closed itself."
        : problem.endedReason === "watch-removed" ? "The watch was removed. Customer recovery is unverified."
        : "The affected public page or listing passed the health check that detected the outage.";
      customers.unshift({ record: "Product health", at: problem.endedAt, detail });
    }
    const approvals = cards.filter((card) => card.project === project && card.taskId && taskIds.has(card.taskId)
      && approval(card) && Date.parse(card.createdAt) >= Date.parse(since)).map((card): RecoveryEvidence => {
      const granted = card.answer?.by === "operator" && !card.answer.expired && card.answer.optionId === "allow";
      return { record: `Card ${card.id}`, card: card.id, at: card.answer?.answeredAt ?? card.createdAt,
        detail: `${card.title} — ${granted ? "Operator allowed" : card.answer ? "Closed without an Allow" : "Waiting for approval"}.` };
    });
    const explicitlyVerified = problem?.endedReason === "watch-removed" && customerRows.length > 0;
    const recovered = !!data && (watchedAgain || explicitlyVerified) && !unproven;
    const status = falseAlarm ? "false-alarm" : recovered ? "recovered" : "open";
    const investigation = data?.outageInvestigations?.[problem ? outageKey(problem) : alert!.questionKey] ?? alert?.outageInvestigation;
    const next = status !== "open" ? null : {
      owner: unproven && data ? (unproven.task.owner === "operator" ? "Operator" : personaName(unproven.task.persona, names)) : personaName("rowan", names),
      investigation: !problem ? "Recover the missing product health record and verify the affected customer path."
        : !data ? "Read the Project record and verify the affected customer path."
        : problem.endedReason === "watch-removed" ? "Verify the affected customer path after the watch was removed."
        : !problem.endedAt ? investigation?.next ?? "Recheck the affected customer path and investigate the continuing failure."
        : `Check the customer evidence for “${unproven?.criterion.slice("Customers:".length).trim() ?? "the affected path"}” and record what works now.`
    };
    return {
      id, project, title: data?.title ?? project, channel, status, next, workReference: status === "open" ? workReference : null,
      ...(investigation ? { investigation: investigation.finding } : {}),
      harm: { record: alert ? `Outage card ${alert.id}` : "Product health", card: alert?.id, at: since, detail: problem?.reason ?? alert!.body },
      reproduction: problem ? { record: "Product health", at: problem.confirmedAt, detail: "Repeated failed checks confirmed the outage while a separate site answered." } : null,
      tests, approvals, customers,
      release: release ? { record: `Release record · ${release.kind} ${release.version}`, at: releasedAt!,
        detail: `Seen on the affected channel during the outage. ${release.evidence?.saw ?? "The observation detail is missing."}` } : null,
      releaseCheck: check && during(check.at) ? { record: "Release check", at: check.at,
        detail: check.note ?? (check.ok && check.version ? `Saw version ${check.version}.` : "The version could not be verified.") } : null
    };
  }

  const episodes = problems.map((problem) => {
    const key = outageKey(problem);
    const card = alerts.get(key);
    alerts.delete(key);
    return build(problem, card, card?.id ?? key);
  });
  for (const card of alerts.values()) episodes.push(build(undefined, card, card.id));
  return episodes.sort((a, b) => Number(b.status === "open") - Number(a.status === "open") || Date.parse(b.harm.at) - Date.parse(a.harm.at));
}
