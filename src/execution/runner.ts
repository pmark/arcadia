import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  buildCodingAgentCommand,
  packetBoundConfigurationArgs,
  codingAgentLabel,
  codingAgentExecutionError,
  finalMessageFromExecution,
  isUninvokedFinalMessage
} from "../codingAgents/adapters.js";
import {
  attachMissionLogToExecutionRun,
  attachArtifactToExecutionRun,
  buildStatusReportData,
  buildWeeklyReviewData,
  createArtifactRecord,
  createExecutionRun,
  createMissionLog,
  createReviewItem,
  getCodexInvocationForPlan,
  getCodexInvocation,
  getExecutionPlan,
  getExecutionRun,
  getMilestone,
  getProject,
  getProjectMetadata,
  getWorkItem,
  updateExecutionRunStatus,
  updateExecutionRunStep,
  upsertProducedArtifact,
  updateCodexInvocationStatus,
  updateWorkItem
} from "../db/repositories.js";
import { isRequiresReviewValue, type CodexInvocationPurpose } from "../domain/constants.js";
import type {
  Artifact,
  CodexInvocation,
  ExecutionPlanSummary,
  ExecutionRunSummary,
  WorkItemSummary
} from "../domain/types.js";
import type { ProviderAdapterRegistry } from "../codingAgents/providerAdapters.js";
import { loadProviderAdapterRegistry, type CodingAgentProfile } from "../intent/registries.js";
import { writeMissionLogMarkdown, buildMissionLogRelativePath } from "../markdown/missionLog.js";
import { renderRunSummary, writePublicationPacket, writeSpecificationArtifact } from "../markdown/executionArtifacts.js";
import { writeStatusReport } from "../markdown/statusReport.js";
import { writeWeeklyReviewReport } from "../markdown/weeklyReview.js";
import { CODEX_REPO_PATH_REQUIRED_MESSAGE } from "../projects/setup.js";
import {
  validatePlanningArtifact,
  type PlanningArtifactValidationIssue,
  type PlanningArtifactValidationResult
} from "../stewardship/artifactValidator.js";
import { createId } from "../utils/id.js";
import { localDateStamp } from "../utils/time.js";
import { getWorkspacePaths, toWorkspaceRelativePath } from "../workspace/paths.js";
import { authorizePlanningRunFromRepository } from "./planningAuthorization.js";

export interface ExecutionResult {
  run: ExecutionRunSummary;
  missionLogPath: string | null;
}

export interface ExecutePlanOptions {
  allowCodexPlanning?: boolean;
  allowCodexBuild?: boolean;
  agentProfile?: string;
  codingAgentProfiles?: CodingAgentProfile[];
  runId?: string;
  decisionId?: string;
  invocationId?: string;
}

type RunStepInput = Parameters<typeof createExecutionRun>[1]["steps"][number];
type CodexStepStatus = "completed" | "requires_review" | "failed";

interface ExecutedCodexStep {
  invocationId: string;
  status: CodexStepStatus;
  command: string;
  output: string | null;
  error: string | null;
  artifactPath: string | null;
  artifact: Artifact | null;
  additionalArtifacts: Artifact[];
}

interface PlanningValidationSidecar {
  validator: "deterministic_planning_artifact_validator";
  artifactKind: "planning_artifact";
  status: "passed" | "failed" | "not_run";
  summary: string;
  packetPath: string;
  artifactPath: string;
  validation: PlanningArtifactValidationResult | null;
}

interface PlanningValidationOutcome {
  status: "passed" | "failed" | "not_run";
  summary: string;
  validation: PlanningArtifactValidationResult | null;
  sidecarRelativePath: string;
  artifact: Artifact;
}

export function executePlan(
  db: Database.Database,
  workspace: string,
  plan: ExecutionPlanSummary,
  options: ExecutePlanOptions = {}
): ExecutionResult {
  const workItem = getWorkItem(db, plan.work_item_id);
  if (!workItem) {
    throw new Error(`Action is required: ${plan.work_item_id}`);
  }
  const protectedPlanning = plan.steps.some((step) => step.executor_type === "codex_planning");
  if (protectedPlanning && (!options.runId || !options.decisionId || !options.invocationId)) {
    throw new Error("Planning execution requires an approved Decision for this Action, plan, and packet.");
  }
  const existingRun = options.runId ? getExecutionRun(db, options.runId) : null;
  if (options.runId && (!existingRun || existingRun.plan_id !== plan.id || existingRun.work_item_id !== workItem.id)) {
    throw new Error("Queued planning Run does not match the Action and plan.");
  }

  const stepResults: RunStepInput[] = [];
  const artifacts: Artifact[] = [];
  const completedCodexInvocationIds: string[] = [];
  let runStatus: "completed" | "requires_review" | "failed" = "completed";

  for (const step of plan.steps) {
    if (step.executor_type === "codex_planning" || step.executor_type === "codex_build") {
      const allowed = step.executor_type === "codex_planning" ? options.allowCodexPlanning : options.allowCodexBuild;
      if (!allowed) {
        stepResults.push({
          planStepId: step.id,
          status: "requires_review",
          command: step.command,
          output: step.needs_operator ?? "This Codex step requires explicit approval.",
          error: step.needs_operator ?? "Execution paused for explicit Codex approval.",
          artifactPath: null
        });
        runStatus = "requires_review";
        break;
      }

      try {
        const executed = executeCodexStep(db, workspace, workItem, plan, step.id, step.executor_type, options);
        if (executed.artifact) {
          artifacts.push(executed.artifact);
        }
        artifacts.push(...executed.additionalArtifacts);
        stepResults.push({
          planStepId: step.id,
          status: executed.status,
          command: executed.command,
          output: executed.output,
          error: executed.error,
          artifactPath: executed.artifactPath
        });
        completedCodexInvocationIds.push(executed.invocationId);
        if (executed.status === "completed") {
          continue;
        }
        runStatus = executed.status;
        break;
      } catch (error) {
        stepResults.push({
          planStepId: step.id,
          status: "failed",
          command: step.command,
          output: null,
          error: error instanceof Error ? error.message : String(error),
          artifactPath: null
        });
        runStatus = "failed";
        break;
      }
    }

    if (step.executor_type !== "deterministic" || step.safe_to_run !== 1) {
      stepResults.push({
        planStepId: step.id,
        status: "requires_review",
        command: step.command,
        output: step.needs_operator ?? "This step requires review or Codex.",
        error: step.needs_operator ?? "Execution paused for explicit input.",
        artifactPath: null
      });
      runStatus = "requires_review";
      break;
    }

    try {
      const executed = executeDeterministicStep(db, workspace, workItem, step.skill_name);
      if (executed.artifact) {
        artifacts.push(executed.artifact);
      }
      stepResults.push({
        planStepId: step.id,
        status: "completed",
        command: step.command,
        output: executed.output,
        error: null,
        artifactPath: executed.artifact?.path ?? null
      });
    } catch (error) {
      stepResults.push({
        planStepId: step.id,
        status: "failed",
        command: step.command,
        output: null,
        error: error instanceof Error ? error.message : String(error),
        artifactPath: null
      });
      runStatus = "failed";
      break;
    }
  }

  const provenanceInvocation = completedCodexInvocationIds[0]
    ? getCodexInvocation(db, completedCodexInvocationIds[0])
    : null;
  const run = existingRun ?? createExecutionRun(db, {
      workItemId: workItem.id,
      planId: plan.id,
    status: runStatus,
    summary: summaryForRunStatus(runStatus, workItem),
    executorName: provenanceInvocation?.agent_profile ?? null,
    executionProfileJson: provenanceInvocation?.execution_profile_json ?? null,
    providerMappingId: provenanceInvocation?.provider_mapping_id ?? null,
    providerBindingId: provenanceInvocation?.provider_binding_id ?? null,
      steps: stepResults,
      artifactIds: artifacts.map((artifact) => artifact.id)
    });

  if (!run) {
    throw new Error("Run could not be created.");
  }

  if (existingRun) {
    for (const step of stepResults) {
      updateExecutionRunStep(db, existingRun.id, step.planStepId, step);
    }
    for (const artifact of artifacts) {
      attachArtifactToExecutionRun(db, existingRun.id, artifact.id);
    }
  }

  for (const invocationId of completedCodexInvocationIds) {
    db.prepare("UPDATE codex_invocations SET run_id = ?, updated_at = ? WHERE id = ?").run(
      run.id,
      new Date().toISOString(),
      invocationId
    );
  }

  const missionLog = createRunMissionLog(db, workspace, workItem, run, runStatus, artifacts);
  const updatedRun = attachMissionLogToExecutionRun(db, run.id, missionLog.id);
  if (existingRun) {
    updateExecutionRunStatus(db, run.id, runStatus, {
      pid: null,
      summary: summaryForRunStatus(runStatus, workItem)
    });
    db.prepare("UPDATE execution_plans SET status = ?, updated_at = ? WHERE id = ?")
      .run(runStatus, new Date().toISOString(), plan.id);
  }

  if (runStatus === "completed") {
    if (protectedPlanning) {
      updateWorkItem(db, workItem.id, {
        queue: "requires_review",
        workClassification: "requires_review",
        status: "in_progress",
        nextAction: "Review Validation and accept or reject the final planning Artifact."
      });
    } else {
      updateWorkItem(db, workItem.id, { status: "done" });
    }
  } else if (runStatus === "requires_review") {
    updateWorkItem(db, workItem.id, {
      queue: "requires_review",
      workClassification: "requires_review",
      nextAction: !protectedPlanning && artifacts.some((artifact) => artifact.artifact_type === "build_execution_context")
        ? "Obtain protected validation and preservation evidence, then complete the Action through the governed path."
        : "Review the failed Validation and request a revised planning Run."
    });
  } else {
    updateWorkItem(db, workItem.id, {
      queue: "blocked",
      workClassification: "blocked",
      status: "blocked",
      nextAction: "Review the failed run."
    });
  }

  return {
    run: getExecutionRun(db, run.id) ?? updatedRun ?? run,
    missionLogPath: missionLog.markdown_path
  };
}

function executeCodexStep(
  db: Database.Database,
  workspace: string,
  workItem: WorkItemSummary,
  plan: ExecutionPlanSummary,
  planStepId: string,
  executorType: "codex_planning" | "codex_build",
  options: ExecutePlanOptions
): ExecutedCodexStep {
  const purpose: CodexInvocationPurpose = executorType === "codex_build" ? "build" : "planning";
  const invocation = options.invocationId
    ? getCodexInvocation(db, options.invocationId)
    : getCodexInvocationForPlan(db, {
        workItemId: workItem.id,
        planId: plan.id,
        purpose
      });
  if (!invocation) {
    throw new Error("Codex invocation packet is required before execution.");
  }
  if (options.agentProfile && options.agentProfile !== invocation.agent_profile) {
    throw new Error(`Coding agent profile ${options.agentProfile} does not match packet profile ${invocation.agent_profile}.`);
  }
  const profile = selectExecutionProfile({
    ...options,
    agentProfile: invocation.agent_profile
  }, purpose);
  if (profile.sandbox === "danger-full-access") {
    throw new Error("Arcadia-managed coding-agent execution refuses danger-full-access profiles.");
  }

  const promptPath = path.join(workspace, invocation.prompt_path);
  const jsonlOutputPath = path.join(workspace, invocation.jsonl_output_path);
  const finalMessagePath = path.join(workspace, invocation.final_message_path);
  const projectRepositoryPath = workItem.project_id ? getProjectMetadata(db, workItem.project_id)?.repo_path : null;
  if (workItem.project_id && !projectRepositoryPath) {
    const message = CODEX_REPO_PATH_REQUIRED_MESSAGE;
    updateCodexInvocationStatus(db, invocation.id, "failed");
    createReviewItem(db, {
      workItemId: workItem.id,
      planId: plan.id,
      projectId: workItem.project_id,
      decisionNeeded: `Requires Review: ${message}`,
      recommendation: "Set project_metadata.repo_path for this project, then regenerate the Codex packet.",
      sourceInput: workItem.raw_input,
      proposedAction: message,
      resolvedIntent: `codex_${purpose}`,
      confidenceLabel: "high",
      confidence: 1,
      missingFields: ["repository path"],
      context: {
        workItemId: workItem.id,
        planId: plan.id,
        invocationId: invocation.id,
        reason: message
      }
    });
    return {
      invocationId: invocation.id,
      status: "requires_review",
      command: invocation.command,
      output: message,
      error: message,
      artifactPath: invocation.prompt_path,
      artifact: null,
      additionalArtifacts: []
    };
  }
  const executionScope = projectRepositoryPath ?? invocation.workspace_scope;
  // The packet binds model and effort arguments at preparation time; reproduce
  // them or refuse before any provider process starts (Issue #1909).
  const configurationArgs = packetBoundArguments(workspace, invocation);
  if (!configurationArgs) {
    throw new Error(
      `The model and effort arguments bound to packet ${invocation.id} cannot be reproduced from the current ` +
      "provider adapter registry; refusing before the provider starts. Regenerate the packet."
    );
  }
  const preparedCommand = buildCodingAgentCommand(profile, executionScope, finalMessagePath, configurationArgs);
  const args = preparedCommand.args;
  const command = preparedCommand.displayCommand;

  if (!existsSync(promptPath)) {
    updateCodexInvocationStatus(db, invocation.id, "failed");
    const summary = `Planning artifact validation not run: packet file is missing: ${invocation.prompt_path}`;
    if (purpose === "planning") {
      const validation = recordPlanningArtifactValidationNotRun(db, workspace, workItem, invocation, summary);
      return {
        invocationId: invocation.id,
        status: "failed",
        command,
        output: validation.summary,
        error: validation.summary,
        artifactPath: validation.sidecarRelativePath,
        artifact: validation.artifact,
        additionalArtifacts: []
      };
    }
    throw new Error(`Coding-agent invocation packet file is missing: ${invocation.prompt_path}`);
  }

  const promptBytes = readFileSync(promptPath);
  const prompt = promptBytes.toString("utf8");
  let childPrompt = prompt;
  let buildScopeArtifact: Artifact | null = null;
  if (purpose === "build") {
    if (invocation.status !== "packet_created" || invocation.work_item_id !== workItem.id ||
        invocation.plan_id !== plan.id || (invocation.plan_step_id !== planStepId &&
          !(invocation.plan_step_id === null && plan.steps.filter((step) => step.executor_type === "codex_build").length === 1)) ||
        workItem.status === "done" || workItem.status === "blocked" ||
        workItem.queue === "blocked" || workItem.work_classification === "blocked") {
      throw new Error("Build invocation or Action is no longer eligible for this plan.");
    }
    if (!Buffer.from(prompt, "utf8").equals(promptBytes)) throw new Error("Build packet is not valid UTF-8.");
    const packetSha256 = createHash("sha256").update(promptBytes).digest("hex");
    const reviews = db.prepare("SELECT id, status, context_json, codex_invocation_id, resolved_intent FROM review_items WHERE project_id = ? ORDER BY created_at DESC, rowid DESC")
      .all(workItem.project_id) as Array<{ id: string; status: string; context_json: string; codex_invocation_id: string | null; resolved_intent: string | null }>;
    const promotionOrigin = /^\[planning-promotion:([^\]]+)\]$/.exec(workItem.clarification_source ?? "")?.[1];
    const bindings: Array<{ id: string; status: string; intent: string | null; binding: Record<string, unknown>; linked: boolean }> = [];
    for (const review of reviews) {
      try {
        const context = JSON.parse(review.context_json) as { planningPromotion?: Record<string, unknown> };
        const linked = context.planningPromotion?.buildInvocationId === invocation.id ||
          (review.codex_invocation_id === invocation.id && review.resolved_intent === "CodexBuildPacketApproval");
        if (review.id === promotionOrigin || linked) {
          bindings.push({ id: review.id, status: review.status, intent: review.resolved_intent, binding: context.planningPromotion ?? {}, linked });
        }
      } catch {
        if (review.id === promotionOrigin || (review.codex_invocation_id === invocation.id && review.resolved_intent === "CodexBuildPacketApproval")) {
          throw new Error("Build packet promotion binding is malformed.");
        }
      }
    }
    const origin = promotionOrigin ? bindings.find((entry) => entry.id === promotionOrigin) : null;
    if (promotionOrigin && (!origin || origin.status !== "approved" || origin.binding.actionId !== workItem.id || origin.binding.actionDocRef !== (workItem.doc_ref?.trim() ?? ""))) {
      throw new Error("Build packet promotion origin is missing or inconsistent.");
    }
    const promotion = bindings.find((entry) => entry.linked) ?? origin;
    if (promotion) {
      const expected = {
        actionId: promotion.intent === "CodexBuildPacketApproval" ? (workItem.doc_ref?.split("#").at(-1) ?? workItem.id) : (promotionOrigin ? workItem.id : (workItem.doc_ref?.split("#").at(-1) ?? workItem.id)),
        actionDocRef: workItem.doc_ref?.trim() ?? "",
        repoPath: projectRepositoryPath?.trim() ?? "",
        buildProfile: invocation.agent_profile,
        buildInvocationId: invocation.id,
        buildPacketPath: invocation.prompt_path,
        buildPacketSha256: packetSha256
      };
      const allowedStatus = promotion.intent === "CodexBuildPacketApproval"
        ? ["open", "approved"].includes(promotion.status) : promotion.status === "approved";
      if (!allowedStatus || (promotion.id === promotionOrigin && promotion.binding.buildPlanId !== plan.id) ||
          Object.entries(expected).some(([key, value]) => promotion.binding[key] !== value)) {
        throw new Error("Build packet record is not eligible or does not match the current Action and packet.");
      }
    }
    const scope = {
      source: "manual_work_run", workItemId: workItem.id, planId: plan.id,
      planStepId, invocationId: invocation.id, packetPath: invocation.prompt_path,
      packetSha256, profile: invocation.agent_profile, repository: executionScope,
      promotionRecordId: promotion?.id ?? null, promotionRecordStatus: promotion?.status ?? null,
      promotionOriginId: promotionOrigin ?? null
    };
    const scopePath = path.join(path.dirname(invocation.prompt_path), `build-execution-context-${createId("artifact")}.json`);
    writeFileSync(path.join(workspace, scopePath), `${JSON.stringify(scope, null, 2)}\n`, { flag: "wx" });
    buildScopeArtifact = createArtifactRecord(db, {
      projectId: workItem.project_id, workItemId: workItem.id,
      title: `Build execution context: ${workItem.title}`,
      artifactType: "build_execution_context", status: "drafted", path: scopePath
    });
    childPrompt = `${prompt}\n\nArcadia current manual execution context: ${JSON.stringify(scope)}\nThe CLI caller requested this current execution attempt of this packet${promotion ? "; the listed promotion record binds the prepared packet bytes" : "; no promotion Decision is attested"}. This context does not attest the caller identity or an external approval. This is not a canonical Session claim and does not override Go, enrollment, ownership, PR, credential, merge, deployment, or other external gates. Do not automatically start another attempt. Follow all remaining gates.\n`;
  }

  if (purpose === "planning") {
    const authorization = authorizePlanningRunFromRepository(db, workspace, {
      runId: options.runId ?? "",
      planId: plan.id,
      decisionId: options.decisionId ?? "",
      invocationId: invocation.id
    });
    if (!authorization.authorized) {
      updateCodexInvocationStatus(db, invocation.id, "failed");
      const validation = recordPlanningArtifactValidationNotRun(
        db,
        workspace,
        workItem,
        invocation,
        `Planning Validation not run: ${authorization.reason}`
      );
      return {
        invocationId: invocation.id,
        status: "failed",
        command,
        output: validation.summary,
        error: validation.summary,
        artifactPath: validation.sidecarRelativePath,
        artifact: validation.artifact,
        additionalArtifacts: []
      };
    }
  }

  updateCodexInvocationStatus(db, invocation.id, "running");
  const result = spawnSync(profile.command, args, {
    cwd: executionScope,
    input: childPrompt,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
    timeout: 30 * 60 * 1000,
    killSignal: "SIGTERM"
  });

  writeFileSync(
    jsonlOutputPath,
    [result.stdout ?? "", result.stderr ?? ""].filter(Boolean).join("\n"),
    "utf8"
  );
  if (isUninvokedFinalMessage(finalMessagePath)) {
    writeFileSync(finalMessagePath, finalMessageFromExecution({
      profile,
      finalMessagePath,
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? ""
    }), "utf8");
  }

  const providerError = codingAgentExecutionError(profile, result.stdout ?? "");
  if (result.error || result.status !== 0 || providerError) {
    updateCodexInvocationStatus(db, invocation.id, "failed");
    const diagnostic = createArtifactRecord(db, {
      projectId: workItem.project_id,
      workItemId: workItem.id,
      title: `Planning executor diagnostic: ${workItem.title}`,
      artifactType: "planning_executor_diagnostic",
      status: "drafted",
      path: invocation.jsonl_output_path
    });
    const partial = existsSync(finalMessagePath) && statSync(finalMessagePath).size > 0
      ? upsertProducedArtifact(db, {
          projectId: workItem.project_id,
          workItemId: workItem.id,
          title: `Partial planning Artifact: ${workItem.title}`,
          artifactType: "planning_partial_artifact",
          status: "drafted",
          path: invocation.final_message_path,
          convertPathlessExpected: false
        })
      : null;
    const validation = purpose === "planning"
      ? recordPlanningArtifactValidationNotRun(
          db,
          workspace,
          workItem,
          invocation,
          providerError ? `Planning Validation not run: ${providerError}` : `Planning Validation not run: executor exited with status ${result.status ?? "unknown"}.`
        )
      : null;
    return {
      invocationId: invocation.id,
      status: "failed",
      command,
      output: result.stdout || null,
      error: result.error?.message ?? providerError ?? result.stderr ?? `${codingAgentLabel(profile)} command failed with status ${result.status}`,
      artifactPath: partial?.path ?? diagnostic.path,
      artifact: validation?.artifact ?? diagnostic,
      // `diagnostic` is already returned as `artifact` whenever there is no
      // separate validation artifact (i.e. purpose is "build"); listing it
      // again here duplicated its id in the caller's combined artifacts
      // list, which fails run_artifacts' (run_id, artifact_id) unique
      // constraint the moment a codex_build step's executor invocation
      // fails (e.g. an expired provider auth session).
      additionalArtifacts: [...(validation ? [diagnostic] : []), ...(partial ? [partial] : []), ...(buildScopeArtifact ? [buildScopeArtifact] : [])]
    };
  }

  let validationOutput: string;
  let validationArtifact: Artifact | null = null;
  let status: CodexStepStatus = "completed";
  let error: string | null = null;

  if (purpose === "planning") {
    const planningArtifact = upsertProducedArtifact(db, {
      projectId: workItem.project_id,
      workItemId: workItem.id,
      title: `Planning Artifact: ${workItem.title}`,
      artifactType: "planning_artifact",
      status: "drafted",
      path: invocation.final_message_path,
      convertPathlessExpected: true
    });
    const validation = recordPlanningArtifactValidation(db, workspace, workItem, plan, invocation);
    validationOutput = validation.summary;
    if (validation.status === "failed") {
      status = "requires_review";
      error = validation.summary;
      createPlanningValidationReviewItem(
        db,
        workItem,
        plan,
        invocation,
        validation.validation!,
        validation.summary,
        validation.sidecarRelativePath,
        planningArtifact,
        options.runId ?? null
      );
    } else if (validation.status === "passed") {
      createPlanningAcceptanceDecision(db, workItem, plan, invocation, planningArtifact, options.runId ?? null);
    } else {
      status = "failed";
      error = validation.summary;
    }
    validationArtifact = validation.artifact;
    updateCodexInvocationStatus(db, invocation.id, status === "failed" ? "failed" : "completed");
    db.prepare("UPDATE codex_invocations SET plan_step_id = ?, run_id = ?, updated_at = ? WHERE id = ?").run(
      planStepId,
      options.runId ?? null,
      new Date().toISOString(),
      invocation.id
    );
    return {
      invocationId: invocation.id,
      status,
      command,
      output: [
        `${codingAgentLabel(profile)} ${purpose} output captured: ${invocation.jsonl_output_path}`,
        validationOutput
      ].filter(Boolean).join("\n"),
      error,
      artifactPath: invocation.final_message_path,
      artifact: validationArtifact,
      additionalArtifacts: [planningArtifact]
    };
  }

  // A normal child exit proves only that the process ended. Protected
  // validation and governed completion are separate evidence boundaries.
  status = "requires_review";
  validationOutput = "Build process exited successfully; protected validation, preservation and governed completion evidence are still required.";
  error = validationOutput;
  updateCodexInvocationStatus(db, invocation.id, "completed");
  db.prepare("UPDATE codex_invocations SET plan_step_id = ?, updated_at = ? WHERE id = ?").run(
    planStepId,
    new Date().toISOString(),
    invocation.id
  );

  return {
    invocationId: invocation.id,
    status,
    command,
    output: [
      `${codingAgentLabel(profile)} ${purpose} output captured: ${invocation.jsonl_output_path}`,
      validationOutput
    ].filter(Boolean).join("\n"),
    error,
    artifactPath: invocation.final_message_path,
    artifact: validationArtifact,
    additionalArtifacts: buildScopeArtifact ? [buildScopeArtifact] : []
  };
}

function recordPlanningArtifactValidation(
  db: Database.Database,
  workspace: string,
  workItem: WorkItemSummary,
  plan: ExecutionPlanSummary,
  invocation: CodexInvocation
): PlanningValidationOutcome {
  const packetPath = path.join(workspace, invocation.prompt_path);
  const artifactPath = path.join(workspace, invocation.final_message_path);

  if (!existsSync(packetPath)) {
    return recordPlanningArtifactValidationNotRun(
      db,
      workspace,
      workItem,
      invocation,
      `Planning artifact validation not run: packet file is missing: ${invocation.prompt_path}`
    );
  }

  if (!existsSync(artifactPath)) {
    return recordPlanningArtifactValidationNotRun(
      db,
      workspace,
      workItem,
      invocation,
      `Planning artifact validation not run: artifact file is missing: ${invocation.final_message_path}`
    );
  }

  const validation = validatePlanningArtifact({
    packetText: readFileSync(packetPath, "utf8"),
    artifactText: readFileSync(artifactPath, "utf8")
  });
  const status = validation.passed ? "passed" : "failed";
  const summary = summarizePlanningValidation(status, validation);
  const sidecar = writePlanningValidationSidecar(workspace, invocation, {
    validator: "deterministic_planning_artifact_validator",
    artifactKind: "planning_artifact",
    status,
    summary,
    packetPath: invocation.prompt_path,
    artifactPath: invocation.final_message_path,
    validation
  });
  const artifact = createPlanningValidationArtifact(db, workItem, sidecar, status);

  return { status, summary, validation, sidecarRelativePath: sidecar, artifact };
}

function recordPlanningArtifactValidationNotRun(
  db: Database.Database,
  workspace: string,
  workItem: WorkItemSummary,
  invocation: CodexInvocation,
  summary: string
): PlanningValidationOutcome {
  const sidecar = writePlanningValidationSidecar(workspace, invocation, {
    validator: "deterministic_planning_artifact_validator",
    artifactKind: "planning_artifact",
    status: "not_run",
    summary,
    packetPath: invocation.prompt_path,
    artifactPath: invocation.final_message_path,
    validation: null
  });
  const artifact = createPlanningValidationArtifact(db, workItem, sidecar, "not_run");
  return { status: "not_run", summary, validation: null, sidecarRelativePath: sidecar, artifact };
}

function writePlanningValidationSidecar(
  workspace: string,
  invocation: CodexInvocation,
  sidecar: PlanningValidationSidecar
): string {
  const relativePath = path.join(path.dirname(invocation.final_message_path), "planning-validation.json");
  const absolutePath = path.join(workspace, relativePath);
  mkdirSync(path.dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, `${JSON.stringify(sidecar, null, 2)}\n`, "utf8");
  return toWorkspaceRelativePath(workspace, absolutePath);
}

function createPlanningValidationArtifact(
  db: Database.Database,
  workItem: WorkItemSummary,
  sidecarRelativePath: string,
  status: PlanningValidationOutcome["status"]
): Artifact {
  return createArtifactRecord(db, {
    projectId: workItem.project_id,
    workItemId: workItem.id,
    title: `Planning artifact validation: ${workItem.title}`,
    artifactType: "planning_artifact_validation",
    status: status === "passed" ? "ready" : "drafted",
    path: sidecarRelativePath
  });
}

function createPlanningValidationReviewItem(
  db: Database.Database,
  workItem: WorkItemSummary,
  plan: ExecutionPlanSummary,
  invocation: CodexInvocation,
  validation: PlanningArtifactValidationResult,
  summary: string,
  sidecarRelativePath: string,
  planningArtifact: Artifact,
  runId: string | null
): void {
  const existing = db.prepare(
    `SELECT id FROM review_items
     WHERE resolved_intent = 'codex_planning_artifact_validation'
       AND codex_invocation_id = ?
     LIMIT 1`
  ).get(invocation.id) as { id: string } | undefined;
  if (existing) {
    return;
  }
  createReviewItem(db, {
    workItemId: workItem.id,
    planId: plan.id,
    projectId: workItem.project_id,
    artifactId: planningArtifact.id,
    codexInvocationId: invocation.id,
    decisionNeeded: [
      `Planning artifact validation failed for "${workItem.title}".`,
      renderIssuesForOperator("Failures", validation.failures),
      renderIssuesForOperator("Warnings", validation.warnings)
    ].filter(Boolean).join("\n"),
    recommendation: [
      summary,
      `Review ${invocation.final_message_path} against ${invocation.prompt_path}.`,
      `Validation result: ${sidecarRelativePath}`
    ].join("\n"),
    sourceInput: workItem.raw_input,
    proposedAction: "Revise the Codex planning artifact before treating it as ready for operator review.",
    resolvedIntent: "codex_planning_artifact_validation",
    confidenceLabel: "high",
    confidence: 1,
    missingFields: validation.failures.map((failure) => failure.code),
    context: {
      codexInvocationId: invocation.id,
      packetPath: invocation.prompt_path,
      artifactPath: invocation.final_message_path,
      validationResultPath: sidecarRelativePath,
      runId,
      validation
    }
  });
}

function createPlanningAcceptanceDecision(
  db: Database.Database,
  workItem: WorkItemSummary,
  plan: ExecutionPlanSummary,
  invocation: CodexInvocation,
  planningArtifact: Artifact,
  runId: string | null
): void {
  const existing = db.prepare(
    `SELECT id FROM review_items
     WHERE resolved_intent = 'CodexPlanningArtifactAcceptance'
       AND artifact_id = ?
       AND json_extract(context_json, '$.runId') IS ?
     LIMIT 1`
  ).get(planningArtifact.id, runId) as { id: string } | undefined;
  if (existing) {
    return;
  }
  createReviewItem(db, {
    workItemId: workItem.id,
    planId: plan.id,
    projectId: workItem.project_id,
    artifactId: planningArtifact.id,
    codexInvocationId: invocation.id,
    decisionNeeded: `Accept the validated planning Artifact for "${workItem.title}".`,
    recommendation: "Review the plan and Validation evidence, then accept, reject, or defer it.",
    sourceInput: workItem.raw_input,
    proposedAction: "Accept the validated plan as the ready planning Artifact.",
    resolvedIntent: "CodexPlanningArtifactAcceptance",
    confidenceLabel: "high",
    confidence: 1,
    missingFields: [],
    context: {
      schemaVersion: 1,
      runId,
      artifactPath: planningArtifact.path,
      validationResultPath: path.join(path.dirname(invocation.final_message_path), "planning-validation.json"),
      responsibility: "requires_review"
    }
  });
}

function summarizePlanningValidation(
  status: "passed" | "failed",
  validation: PlanningArtifactValidationResult
): string {
  const base = `Planning artifact validation ${status === "passed" ? "passed" : "failed"}: score ${validation.score}, ${validation.failures.length} failures, ${validation.warnings.length} warnings.`;
  const failures = validation.failures.length > 0 ? ` Failures: ${inlineIssueSummary(validation.failures)}.` : "";
  const warnings = validation.warnings.length > 0 ? ` Warnings: ${inlineIssueSummary(validation.warnings)}.` : "";
  return `${base}${failures}${warnings}`;
}

function inlineIssueSummary(issues: PlanningArtifactValidationIssue[]): string {
  return issues.map((issue) => `${issue.code}: ${issue.message}`).join("; ");
}

function renderIssuesForOperator(label: string, issues: PlanningArtifactValidationIssue[]): string {
  if (issues.length === 0) {
    return `${label}: none.`;
  }

  return [
    `${label}:`,
    ...issues.map((issue) => `- ${issue.code}: ${issue.message}`)
  ].join("\n");
}

/**
 * Reproduce the model and effort arguments a packet bound at preparation
 * (Issue #1909). A packet without a recorded provider selection binds nothing;
 * a recorded selection that is unreadable or no longer reproducible yields null.
 */
function packetBoundArguments(workspace: string, invocation: CodexInvocation): string[] | null {
  let selection: { bindingId?: string | null; effort?: string | null } | null;
  try {
    const metadata = JSON.parse(readFileSync(path.join(workspace, path.dirname(invocation.prompt_path), "metadata.json"), "utf8")) as {
      providerSelection?: { bindingId?: string | null; effort?: string | null } | null;
    };
    selection = metadata.providerSelection ?? null;
  } catch {
    // Packets Arcadia prepares always write metadata.json; one without it records no selection to reproduce.
    selection = null;
  }
  let adapters: ProviderAdapterRegistry | null;
  try {
    // Resolved as packet preparation resolves it, including the bundled-default fallback.
    adapters = loadProviderAdapterRegistry(workspace);
  } catch {
    adapters = null;
  }
  return packetBoundConfigurationArgs({ selection, adapters, preparedCommand: invocation.command });
}

function selectExecutionProfile(options: ExecutePlanOptions, purpose: CodexInvocationPurpose): CodingAgentProfile {
  const profiles = options.codingAgentProfiles ?? [];
  const profile = options.agentProfile
    ? profiles.find((candidate) => candidate.name === options.agentProfile)
    : profiles.find((candidate) => candidate.purpose === purpose);

  if (!profile) {
    throw new Error(`Coding agent profile is required for ${purpose}.`);
  }

  if (profile.purpose !== purpose) {
    throw new Error(`Coding agent profile ${profile.name} is not configured for ${purpose}.`);
  }

  return profile;
}

export function resolvePlanForRun(
  db: Database.Database,
  workItemId: string,
  planId: string | undefined
): ExecutionPlanSummary | null {
  if (planId) {
    const plan = getExecutionPlan(db, planId);
    return plan?.work_item_id === workItemId ? plan : null;
  }

  const row = db
    .prepare("SELECT id FROM execution_plans WHERE work_item_id = ? ORDER BY created_at DESC LIMIT 1")
    .get(workItemId) as { id: string } | undefined;

  return row ? getExecutionPlan(db, row.id) : null;
}

function executeDeterministicStep(
  db: Database.Database,
  workspace: string,
  workItem: WorkItemSummary,
  skillName: string
): { output: string; artifact: Artifact | null } {
  switch (skillName) {
    case "validate_workspace_repository":
      return { output: validateWorkspace(workspace), artifact: null };
    case "generate_status_report": {
      const reportPath = writeStatusReport(workspace, buildStatusReportData(db, workspace));
      const relativePath = toWorkspaceRelativePath(workspace, reportPath);
      const artifact = upsertProducedArtifact(db, {
        projectId: workItem.project_id,
        workItemId: workItem.id,
        title: `Status report: ${workItem.title}`,
        artifactType: "status_report",
        status: "ready",
        path: relativePath,
        convertPathlessExpected: true
      });
      return { output: `Status report written: ${reportPath}`, artifact };
    }
    case "generate_weekly_review": {
      const until = localDateStamp();
      const since = localDateStamp(addDays(new Date(), -6));
      const reportPath = writeWeeklyReviewReport(workspace, buildWeeklyReviewData(db, workspace, { since, until }));
      return { output: `Weekly review written: ${reportPath}`, artifact: null };
    }
    case "prepare_publication_packet": {
      const absolutePath = writePublicationPacket(workspace, workItem);
      const artifact = createArtifactRecord(db, {
        projectId: workItem.project_id,
        workItemId: workItem.id,
        title: `Publication packet: ${workItem.title}`,
        artifactType: "publication_packet",
        status: "drafted",
        path: toWorkspaceRelativePath(workspace, absolutePath)
      });
      return { output: `Publication packet written: ${absolutePath}`, artifact };
    }
    case "prepare_weekly_update_draft": {
      const until = localDateStamp();
      const since = localDateStamp(addDays(new Date(), -6));
      const absolutePath = writeWeeklyReviewReport(workspace, buildWeeklyReviewData(db, workspace, { since, until }));
      const artifact = createArtifactRecord(db, {
        projectId: workItem.project_id,
        workItemId: workItem.id,
        title: `Weekly update draft: ${workItem.title}`,
        artifactType: "weekly_update_draft",
        status: "drafted",
        path: toWorkspaceRelativePath(workspace, absolutePath)
      });
      return { output: `Weekly update draft written: ${absolutePath}`, artifact };
    }
    case "generate_specification_artifact": {
      const absolutePath = writeSpecificationArtifact(workspace, workItem);
      const artifact = createArtifactRecord(db, {
        projectId: workItem.project_id,
        workItemId: workItem.id,
        title: `Specification: ${workItem.title}`,
        artifactType: "specification",
        status: "drafted",
        path: toWorkspaceRelativePath(workspace, absolutePath)
      });
      return { output: `Specification written: ${absolutePath}`, artifact };
    }
    case "create_mission_log_from_run":
      return { output: "Mission log will be written from the final run outcome.", artifact: null };
    default:
      throw new Error(`Unsupported deterministic skill: ${skillName}`);
  }
}

function createRunMissionLog(
  db: Database.Database,
  workspace: string,
  workItem: WorkItemSummary,
  run: ExecutionRunSummary,
  runStatus: "completed" | "requires_review" | "failed",
  artifacts: Artifact[]
) {
  const project = workItem.project_id ? getProject(db, workItem.project_id) : null;
  const milestone = workItem.milestone_id ? getMilestone(db, workItem.milestone_id) : null;
  const logId = createId("missionLog");
  const markdownPath = buildMissionLogRelativePath(workspace, project?.name ?? "execution", logId);
  const missionLog = createMissionLog(db, {
    id: logId,
    projectId: workItem.project_id,
    milestoneId: workItem.milestone_id,
    workPerformed: renderRunSummary(run),
    result: summaryForRunStatus(runStatus, workItem),
    blockers: runStatus === "completed" ? "" : "Execution requires review before it can continue.",
    nextAction: nextActionForRunStatus(runStatus),
    artifactImpact: artifacts.length > 0
      ? artifacts.map((artifact) => artifact.path ?? artifact.title).join(", ")
      : "Run recorded.",
    markdownPath
  });
  writeMissionLogMarkdown(workspace, { missionLog, project, milestone });
  return missionLog;
}

function validateWorkspace(workspace: string): string {
  const paths = getWorkspacePaths(workspace);
  const requiredPaths = [paths.configFile, paths.databaseFile, paths.projects, paths.artifacts, paths.missionLogs];
  const missing = requiredPaths.filter((requiredPath) => !existsSync(requiredPath));

  if (missing.length > 0) {
    throw new Error(`Workspace validation failed. Missing: ${missing.join(", ")}`);
  }

  return "Workspace validation passed.";
}

function summaryForRunStatus(status: "completed" | "requires_review" | "failed", workItem: WorkItemSummary): string {
  if (status === "completed") {
    return `Completed deterministic execution for "${workItem.title}".`;
  }

  if (isRequiresReviewValue(status)) {
    return `Paused execution for "${workItem.title}" because review input is required.`;
  }

  return `Execution failed for "${workItem.title}".`;
}

function nextActionForRunStatus(status: "completed" | "requires_review" | "failed"): string {
  if (status === "completed") {
    return "Review the generated run record and artifacts.";
  }

  if (isRequiresReviewValue(status)) {
    return "Review the run and provide the required input.";
  }

  return "Inspect the failed run record and decide whether to retry or revise the Action.";
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}
