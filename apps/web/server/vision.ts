import { ARCADIA_VISION_SOURCES, recoverVision, type VisionRecovery } from "../../../src/ask/visionRecovery.ts";
import { resolveReadyWorkspace } from "../../../src/cli/workspace.ts";
import { withReadOnlyDatabase } from "../../../src/db/connection.ts";
import type { LoopApi } from "../../../src/loop/api.ts";
import { portfolioTrace, suggestSynthesis, TraceRefusal } from "../../../src/loop/visionTrace.ts";
import { VisionRefusal, type VisionScope } from "../../../src/loop/visions.ts";
import { TradeOffRefusal } from "../../../src/loop/tradeOffShape.ts";
import { OperatorError, type LoopProject, type OperatorSource } from "../src/contract/operator.ts";
import type { LinkedMilestone } from "../src/contract/vision.ts";

type VisionApi = Pick<LoopApi, "visions" | "visionLedger" | "visionTrace" | "recordVision"> & {
  visionCheckpoints?: LoopApi["visionCheckpoints"];
  productRecoveries?: LoopApi["productRecoveries"];
  tradeOffs?: LoopApi["tradeOffs"];
  changeTradeOffs?: LoopApi["changeTradeOffs"];
  getProject(slug: string): Pick<LoopProject, "tasks" | "plans">;
};
const operator = { surface: "operator" } as const;
const VISION_PROJECT = ARCADIA_VISION_SOURCES.project;

/** The same read-only workspace and recovery used by `arcadia agent-ask vision`. */
export function recoverOperatorVision(): VisionRecovery | undefined {
  try {
    const { workspacePath } = resolveReadyWorkspace();
    return withReadOnlyDatabase(workspacePath, (db) => recoverVision(db));
  } catch {
    return undefined;
  }
}

function scopeOf(project?: string): VisionScope {
  return project === undefined ? { kind: "portfolio" } : { kind: "project", slug: project };
}

function checked<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof VisionRefusal || error instanceof TraceRefusal) {
      const code = error.code === "unknown-project" ? "not_found"
        : ["stale", "request-reused", "already-declared", "not-declared"].includes(error.code) ? "conflict" : "invalid";
      throw new OperatorError(code, error.message);
    }
    throw error;
  }
}

function projectRecords(api: VisionApi, slug: string) {
  // A milestone can outlive its Project or a readable local task record.
  try { return api.getProject(slug); } catch { return null; }
}

/** The trusted Operator surface; request bodies cannot supply an author or ledger verb. */
export function createVisionSource(api: VisionApi, recover?: () => VisionRecovery | undefined): Pick<OperatorSource,
  "vision" | "saveVision" | "changeTradeOffs" | "answerMilestone" | "reviewSuggestion" | "prepareVisionBrief" | "acknowledgeVisionBrief" | "visionReleaseReview"> {
  return {
    prepareVisionBrief(slug) {
      const check = slug === VISION_PROJECT ? api.visionCheckpoints?.observe("handoff", { kind: "coordinator" }) : null;
      return check ? { lines: check.lines, occurrences: check.occurrences } : null;
    },
    acknowledgeVisionBrief(occurrences) {
      api.visionCheckpoints?.acknowledge(occurrences);
    },
    visionReleaseReview() {
      api.visionCheckpoints?.observe("release-review");
    },
    async vision(project) {
      return checked(() => {
        const recovered = project === undefined || project === VISION_PROJECT ? recover?.() : undefined;
        const refreshed = api.visionCheckpoints?.view(recovered, project);
        const portfolio = refreshed?.portfolio ?? api.visions.portfolio();
        const declaration = project === undefined ? api.visions.view(scopeOf()) : api.visions.view(scopeOf(project));
        const allowed = new Set(portfolio.contributions.map((c) => c.project));
        const visibleDeclaration = project === undefined ? {
          ...declaration,
          revisions: declaration.revisions.map((r) => ({ ...r, cites: r.cites?.filter((ref) => allowed.has(ref.split("@")[0])) })),
          current: declaration.current && { ...declaration.current, cites: declaration.current.cites?.filter((ref) => allowed.has(ref.split("@")[0])) }
        } : declaration;
        const entries = refreshed ? [] : api.visionLedger.entries();
        const visibleProjects = project === undefined ? [...allowed] : [...new Set([...allowed, project])];
        const trace = refreshed?.trace ?? portfolioTrace(portfolio, visibleProjects, entries);
        const synthesis = refreshed?.synthesis ?? suggestSynthesis(portfolio, trace, entries);
        const recovery = project === undefined || project === VISION_PROJECT ? refreshed?.recovery ?? recovered : undefined;
        const intentTrace = recovery && (refreshed?.intentions ?? api.visionTrace(recovery));
        const evidencedTasks = new Set(intentTrace?.intentions.flatMap((i) => i.steps.map((s) => s.task)));
        const tasksWithDecisions = recovery && evidencedTasks.size > 0
          ? projectRecords(api, recovery.project)?.tasks.filter((t) => t.openCardId && evidencedTasks.has(t.id)) ?? [] : [];
        const milestones: LinkedMilestone[] = [];
        for (const { project: slug, milestone } of trace.aspirations.flatMap((a) => a.contributions)) {
          if (milestones.some((m) => m.project === slug && m.milestone === milestone)) continue;
          const record = projectRecords(api, slug);
          // A recorded contribution may name a task/Plan title or ID. Ambiguous matches stay unknown.
          const byName = (item: { id: string; title: string }) => item.id === milestone || item.title === milestone;
          const tasks = record?.tasks.filter(byName) ?? [];
          const plans = record?.plans.filter(byName) ?? [];
          const target = tasks.length + plans.length !== 1 ? null : tasks[0]
            ? { kind: "task" as const, id: tasks[0].id } : { kind: "plan" as const, id: plans[0].id };
          const blocked = (status: string) => status === "failed" || status === "needs-you" || status === "paused";
          const arcadia = intentTrace?.project === slug ? intentTrace.intentions.filter((i) => i.milestone === milestone) : [];
          const isBlocked = (intentTrace?.project === slug && intentTrace.m0.waiting.includes(milestone))
            || arcadia.some((i) => i.regression || i.next.kind === "deferred"
            || i.steps.some((s) => s.role === "delivers" && (blocked(s.status) || blocked(s.planStatus))))
            || (target !== null && [...tasks, ...plans].some((item) => blocked(item.status)));
          milestones.push({ project: slug, milestone, target, status: isBlocked ? "blocked" : target || arcadia.length ? "pending" : "unknown" });
        }
        return {
          declaration: visibleDeclaration,
          evidence: recovery ? {
            status: recovery.status, vision: recovery.vision, sources: recovery.sources,
            landmarks: recovery.landmarks, intentions: recovery.intentions, trace: intentTrace!,
            decisionCards: Object.fromEntries(tasksWithDecisions.map((t) => [t.id, t.openCardId!]))
          } : null,
          portfolio: { kind: trace.kind, aspirations: trace.aspirations, projects: trace.projects },
          synthesis: {
            kind: synthesis.kind, declared: synthesis.declared, observed: synthesis.observed,
            suggested: synthesis.suggested, heldChoices: synthesis.heldChoices, authority: synthesis.authority
          },
          milestones,
          productRecoveries: api.productRecoveries?.(project),
          tradeOffs: api.tradeOffs?.(project),
          followUps: refreshed?.followUps.filter((row) => project === undefined || row.project === project)
        };
      });
    },
    async saveVision(project, input) {
      return checked(() => {
        const scope = scopeOf(project);
        const write = { requestId: input.requestId, text: input.text, shareable: input.shareable, by: operator, source: "operator-app" };
        if (input.baseRevision === 0) return api.visions.declare(scope, write);
        return api.visions.revise(scope, { ...write, baseRevision: input.baseRevision });
      });
    },
    async changeTradeOffs(project, change) {
      if (!api.changeTradeOffs) throw new OperatorError("unavailable", "This host can't keep money trade-offs yet.");
      try { return api.changeTradeOffs(project, change); }
      catch (error) {
        if (error instanceof TradeOffRefusal) throw new OperatorError(error.code === "unknown-project" ? "not_found" : error.code === "off" ? "conflict" : "invalid", error.message);
        throw error;
      }
    },
    async answerMilestone({ requestId, milestone, answer, observations }) {
      return checked(() => api.recordVision({ kind: "answer", milestone, answer, observations }, { requestId, by: operator }));
    },
    async reviewSuggestion(input) {
      return checked(() => api.recordVision({ kind: "choice", suggestion: input.suggestion, choice: input.choice, text: input.text }, { requestId: input.requestId, by: operator }));
    }
  };
}
