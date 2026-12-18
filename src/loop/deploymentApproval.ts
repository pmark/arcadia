import { readBoard, type BoardDeploy } from "./board.js";
import { DEPLOY_GROUP, stepDeploys } from "./deployStep.js";
import { checkPlaceLinks, deploymentSiteUrl, placeUrl } from "./places.js";
import type { LoopStore } from "./store.js";
import { LINKS_MAX, RELEASE_LIVE_CHECK, RELEASE_VERIFY_CHECK } from "./types.js";
import type { CardOption, DecisionCard, DeploymentApproval, LoopProject, LoopTask, PlaceLink, TaskAttempt, WorkReport } from "./types.js";

export function releaseOptions(approve: CardOption): CardOption[] {
  return [
    { ...approve, label: "Approve" },
    { id: "deny", label: "Reject", consequence: "Close this request without granting deployment permission." },
    { id: "defer", label: "Defer", consequence: "Set this request aside. Resuming needs a fresh approval." }
  ];
}

export function releaseDetails(
  store: LoopStore, project: LoopProject, task: LoopTask, attemptId: string,
  changes?: BoardDeploy[]
): DeploymentApproval {
  const step = task.boardCode ? readBoard(store.stateDir)?.steps.find(
    (row) => row.code === task.boardCode && row.project === project.slug && row.taskId === task.id && row.group === DEPLOY_GROUP
  ) : undefined;
  const ships = changes ?? (step ? stepDeploys(step) : [{ taskId: task.id, title: task.title, prs: [] }]);
  const checks: DeploymentApproval["checks"] = [];
  for (const url of new Set(ships.flatMap((item) => item.prs))) {
    const seen = step?.deployChecks?.find((pr) => pr.url === url) ?? step?.live?.prs.find((pr) => pr.url === url);
    const state = seen?.checks;
    checks.push({
      title: seen ? `PR #${seen.number} checks` : `Pull request checks (${url})`,
      status: state === "passing" ? "passed" : state === "failing" ? "failed" : state === "pending" ? "pending" : "unknown",
      evidence: seen ? "Last recorded GitHub checks" : undefined
    });
  }
  for (const ship of ships) {
    // The implementation's check report is preparation evidence. It cannot
    // prove this deployment went live, even if a dry run is among its checks.
    const attempt = project.tasks.find((item) => item.id === ship.taskId)?.attempts.filter((row) => row.outcome === "done").at(-1);
    for (const check of attempt?.report?.checks ?? []) {
      if (!check.evidence.trim()) continue;
      checks.push({
        title: check.criterion,
        status: check.met === "yes" ? "passed" : check.met === "no" ? "failed" : "unknown",
        evidence: `Implementation worker reported: ${check.evidence}`
      });
    }
  }
  return { attemptId, changes: ships.map(({ title, prs }) => ({ title, prs })), checks };
}

export function hostReleaseVerified(verification: NonNullable<TaskAttempt["hostDeploy"]>["verification"]): boolean {
  if (!verification) return false;
  return verification.required.length > 0 && verification.required.every((target) => verification.passed.includes(target));
}

function livePlace(links: readonly PlaceLink[] = []): PlaceLink | undefined {
  const destinations = links.filter((link) => link.kind === "live" && (!link.env || link.env === "production"));
  return destinations.find((link) => !link.detected) ?? destinations[0];
}

function releaseCheck(report: WorkReport | undefined, criterion: string) {
  const matches = report?.checks?.filter((check) => check.criterion === criterion && check.evidence.trim());
  return matches?.length === 1 ? matches[0] : undefined;
}

function settingsUrl(value: unknown): string | undefined {
  try { return placeUrl(value); } catch { return undefined; }
}

function probeNamesUrl(evidence: string, url: string): boolean {
  const probed = evidence.match(/https?:\/\/[^\s<>"'`]+/g) ?? [];
  return probed.some((address) => settingsUrl(address) === url || settingsUrl(address.replace(/[),.;]+$/, "")) === url);
}

/** Save the first confirmed production link from this exact approved attempt. */
export function rememberLivePlace(store: LoopStore, project: LoopProject, task: LoopTask, attempt: TaskAttempt): void {
  const links = project.settings.links ?? [];
  if (livePlace(links) || attempt.outcome !== "done" || !attempt.endedAt || links.length >= LINKS_MAX) return;
  const url = deploymentSiteUrl(attempt.report?.liveUrl);
  if (!url || links.some((link) => settingsUrl(link.url) === url) || releaseCheck(attempt.report, RELEASE_LIVE_CHECK)?.met !== "yes") return;
  const verification = releaseCheck(attempt.report, RELEASE_VERIFY_CHECK);
  if (verification?.met !== "yes" || !probeNamesUrl(verification.evidence, url)) return;
  const approved = store.readCards().cards.some((card) =>
    card.project === project.slug && card.taskId === task.id
    && card.deployment?.attemptId === attempt.id && card.deployment.delivered === true
    && card.answer?.by === "operator" && card.answer.optionId === "allow"
  );
  if (!approved) return;
  const link: PlaceLink = {
    kind: "live", name: "Live site", url, env: "production",
    detected: { at: attempt.endedAt, verified: true, evidence: verification.evidence }
  };
  try {
    project.settings.links = checkPlaceLinks([...links, link]);
  } catch {
    // A legacy settings list that cannot be saved must not interrupt settlement.
  }
}

function releaseLocation(
  project: LoopProject | null, attempt: TaskAttempt | undefined
): Pick<NonNullable<DeploymentApproval["result"]>, "liveUrl" | "liveUrlStatus"> {
  const links = project?.settings.links ?? [];
  const configured = settingsUrl(livePlace(links)?.url);
  const reported = settingsUrl(attempt?.report?.liveUrl);
  // Reuse an already saved address without converting a Preview or Tool into a Live link.
  const stored = configured ?? (reported && links.some((link) => settingsUrl(link.url) === reported) ? reported : undefined);
  if (!stored) return { liveUrlStatus: "missing" };
  if (reported && reported !== stored) return { liveUrlStatus: "mismatch" };
  const probe = releaseCheck(attempt?.report, RELEASE_VERIFY_CHECK);
  return probe && probeNamesUrl(probe.evidence, stored) ? { liveUrl: stored } : { liveUrlStatus: "unconfirmed" };
}

function resultFor(card: DecisionCard, attempt: TaskAttempt | undefined, delivered: boolean): NonNullable<DeploymentApproval["result"]> {
  const empty = { live: "unknown", verification: "unknown" } as const;
  if (!card.answer) return { state: "waiting", ...empty };
  if (card.answer.by !== "operator") return { state: "closed", ...empty, live: "no", detail: card.answer.note ?? undefined };
  if (card.answer.optionId !== "allow") return { state: card.answer.optionId === "defer" ? "deferred" : "rejected", ...empty, live: "no" };
  if (!attempt) return { state: "closed", ...empty, detail: "The release attempt is unavailable." };
  if (!attempt.endedAt) {
    const phase = attempt?.hostDeploy?.phase;
    const state = phase === "checking-app" ? "verifying" : phase === "executing" || delivered ? "deploying" : "approved";
    return { state, ...empty, detail: card.answer.note ?? undefined };
  }
  if (attempt.hostDeploy) {
    const successful = attempt.outcome === "done";
    const verification = attempt.hostDeploy.verification;
    const verified = successful && hostReleaseVerified(verification);
    return {
      state: "finished", ...empty, source: "host",
      detail: successful && !verification ? attempt.hostDeploy.output.join("\n") : attempt.summary ?? undefined,
      live: verified ? "yes" : "unknown",
      verification: verified ? "passed" : "unknown"
    };
  }
  const live = releaseCheck(delivered ? attempt.report : undefined, RELEASE_LIVE_CHECK);
  const verified = releaseCheck(delivered ? attempt.report : undefined, RELEASE_VERIFY_CHECK);
  const liveState = live?.met;
  const verification = verified?.met;
  return {
    state: "finished",
    live: liveState === "yes" ? "yes" : liveState === "no" ? "no" : "unknown",
    verification: verification === "no" ? "failed" : liveState === "yes" && verification === "yes" ? "passed" : "unknown",
    source: "worker",
    detail: [card.answer.note, attempt.summary, live?.evidence, verified?.evidence].filter(Boolean).join("\n")
  };
}

/** Project the result from the attempt named by the request, even after a retry. */
export function deploymentCard(card: DecisionCard, project: LoopProject | null): DecisionCard {
  const attempts = project?.tasks.find((task) => task.id === card.taskId)?.attempts;
  const host = attempts?.find((attempt) => attempt.hostDeploy?.cardId === card.id);
  const deployment = card.deployment ?? (host && { attemptId: host.id, changes: [], checks: [] });
  if (!deployment) return card;
  const attempt = attempts?.find((row) => row.id === deployment.attemptId);
  const allow = card.options.find((option) => option.id === "allow");
  const result = resultFor(card, attempt, deployment.delivered === true);
  const location = result.live === "yes" ? releaseLocation(project, attempt) : {};
  return {
    ...card,
    options: allow && !card.deployment ? releaseOptions(allow) : card.options,
    deployment: { ...deployment, result: { ...result, ...location } }
  };
}
