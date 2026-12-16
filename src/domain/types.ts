import type {
  ArtifactStatus,
  ApprovalGateStatus,
  ApprovalGateType,
  AskFeedbackDecision,
  AskRequestStatus,
  BackBurnerFacetTag,
  BackBurnerStatus,
  BackBurnerSurfaceKind,
  ClarificationConfidence,
  ClarificationStatus,
  CodexInvocationPurpose,
  CodexInvocationStatus,
  ExecutionPlanStatus,
  ExecutionRunStatus,
  ExecutionStepStatus,
  ExecutorType,
  GapType,
  MilestoneStatus,
  ProjectStatus,
  QueueName,
  WorkClassification,
  WorkItemStatus
} from "./constants.js";

export interface Project {
  id: string;
  name: string;
  slug: string;
  mission: string;
  goal: string | null;
  outcome?: string | null;
  status: ProjectStatus;
  created_at: string;
  updated_at: string;
}

export interface ProjectMetadata {
  project_id: string;
  aliases: string;
  repo_path: string | null;
  repository_url: string | null;
  project_template: string | null;
  generator_skill: string | null;
  deployment_target: string | null;
  build_agent: string | null;
  staging_url: string | null;
  status_summary: string | null;
  validation_commands: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectContext {
  project: Project;
  metadata: ProjectMetadata | null;
  activeMilestone: Milestone | null;
}

export interface Milestone {
  id: string;
  project_id: string;
  title: string;
  status: MilestoneStatus;
  created_at: string;
  updated_at: string;
}

export interface MilestoneSummary extends Milestone {
  project_name: string;
}

export type ExecutionRoute = "build" | "plan-run";

export interface WorkItem {
  id: string;
  project_id: string | null;
  /** Immutable Ask capture that created this Action, when it came from an Ask. */
  capture_id: string | null;
  milestone_id: string | null;
  title: string;
  raw_input: string;
  queue: QueueName;
  work_classification: WorkClassification;
  responsibility?: WorkClassification;
  next_action: string;
  expected_artifact: string | null;
  status: WorkItemStatus;
  /** Optional coarse time cost (quick|short|session|project). See src/orientation/effort.ts. */
  effort: string | null;
  /**
   * When this Action was taken off every working surface without claiming it
   * was finished. `null` for a live Action. Archiving is distinct from `done`
   * on purpose: `done` asserts the work happened.
   */
  archived_at?: string | null;
  /** Why it was archived. Required at archive time so a later reader can judge restoring it. */
  archive_reason?: string | null;
  /**
   * Source of truth for GTD's "clarify" step; `null` means never evaluated.
   * `next_action` is NOT NULL and may hold only a placeholder, so this — not the
   * text — says whether the Action has a real next action.
   */
  clarification_status: ClarificationStatus | null;
  /** Which kind of gap blocks clarification, when one does. */
  gap_type: GapType | null;
  /** The single highest-leverage question whose answer unblocks the Action. */
  open_question: string | null;
  /** What justified the clarification verdict (an Action detail, a linked doc). */
  clarification_source: string | null;
  /** How far to trust the clarification verdict (high|medium|low). */
  confidence: ClarificationConfidence | null;
  /**
   * The Action this one decomposes. `null` for top-level Actions. Cleared
   * rather than cascaded if the parent is deleted, so a child is never lost.
   */
  parent_work_item_id: string | null;
  /**
   * Where this Action came from in managed documentation
   * (`plan/<plan-slug>#<action-id>`), or `null` for Actions Arcadia captured
   * itself. Ingestion keys on it, and it is what makes the originating plan
   * findable when a run is prepared.
   */
  doc_ref: string | null;
  /** Declared vendor-neutral execution requirement serialized from a managed plan. */
  execution_requirement_json: string | null;
  /**
   * Objective conditions that decide when this Action is finished, as a JSON
   * string array, carried from a managed plan's `acceptance_criteria`. `null`
   * means the Action did not come from a plan that declared any.
   */
  acceptance_criteria_json: string | null;
  /**
   * Remainder Action doc refs this Action was split into (`split_into`),
   * as a JSON string array. `null` for an Action that was never split.
   */
  split_into_json: string | null;
  /** Declared route of a plan Action (`build` or `plan-run`); `null` means route by keywords. */
  execution_route?: ExecutionRoute | null;
  /** One sentence on why this Action matters, mirrored from a plan's optional `why`; `null` when none is declared. */
  why: string | null;
  created_at: string;
  updated_at: string;
}

export interface MissionLog {
  id: string;
  project_id: string | null;
  milestone_id: string | null;
  work_performed: string;
  result: string;
  blockers: string | null;
  next_action: string;
  artifact_impact: string | null;
  markdown_path: string;
  created_at: string;
  updated_at: string;
}

export interface Artifact {
  id: string;
  project_id: string | null;
  work_item_id: string | null;
  title: string;
  artifact_type: string;
  status: ArtifactStatus;
  path: string | null;
  created_at: string;
  updated_at: string;
}

export interface SkillDefinition {
  id: string;
  name: string;
  title: string;
  description: string;
  executor_type: ExecutorType;
  safe_to_run: number;
  created_at: string;
  updated_at: string;
}

export interface ExecutionPlan {
  id: string;
  work_item_id: string;
  capture_id: string | null;
  status: ExecutionPlanStatus;
  summary: string;
  created_at: string;
  updated_at: string;
}

export interface ExecutionPlanStep {
  id: string;
  plan_id: string;
  skill_id: string;
  position: number;
  title: string;
  command: string | null;
  executor_type: ExecutorType;
  safe_to_run: number;
  status: ExecutionStepStatus;
  needs_operator: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExecutionRun {
  id: string;
  work_item_id: string | null;
  plan_id: string | null;
  status: ExecutionRunStatus;
  summary: string;
  mission_log_id: string | null;
  review_item_id: string | null;
  executor_name: string | null;
  pid: number | null;
  retry_of_run_id: string | null;
  execution_profile_json: string | null;
  provider_mapping_id: string | null;
  provider_binding_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExecutionRunStep {
  id: string;
  run_id: string;
  plan_step_id: string;
  status: ExecutionStepStatus;
  command: string | null;
  output: string | null;
  error: string | null;
  artifact_path: string | null;
  created_at: string;
  updated_at: string;
}

export interface RunArtifact {
  id: string;
  run_id: string;
  artifact_id: string;
  created_at: string;
}

export interface AskRequest {
  id: string;
  raw_request: string;
  resolved_intent: string;
  registry_version: number;
  output_kind: string;
  stewardship_json: string | null;
  work_item_id: string | null;
  capture_id: string | null;
  plan_id: string | null;
  prompt_packet_path: string | null;
  status: AskRequestStatus;
  created_at: string;
  updated_at: string;
  /** 1 when intake saw recurrence words (every, daily, weekly, monthly, recurring, schedule). */
  recurrence_flag: number;
  /** 1 when intake saw the planning-recommended pattern. */
  planning_flag: number;
  /** Why this Ask created no new question (`acknowledgement` or `duplicate:<review id>`); null for every other Ask. */
  suppressed_reason: string | null;
  /** The confidence label the rules gave this Ask when routed (`high`, `medium`, `low`); null on older rows. */
  confidence: string | null;
  /** What the operator corrected this Ask to (`work`, `idea`, `answer`, `status`, `reroute`); null when never corrected. */
  corrected_type: string | null;
}

export type ReviewItemStatus = "open" | "approved" | "rejected" | "deferred";

export interface ReviewItem {
  id: string;
  slug: string | null;
  ask_request_id: string | null;
  capture_id: string | null;
  work_item_id: string | null;
  plan_id: string | null;
  project_id: string | null;
  artifact_id: string | null;
  codex_invocation_id: string | null;
  status: ReviewItemStatus;
  decision_needed: string;
  recommendation: string | null;
  source_input: string;
  proposed_action: string;
  resolved_intent: string;
  confidence_label: string;
  confidence: number;
  missing_fields: string;
  context_json: string;
  created_at: string;
  updated_at: string;
  decided_at: string | null;
  decision_note: string | null;
  resulting_ask_request_id: string | null;
  /**
   * The managed document this item was raised from, as `<kind>/<slug>` — for
   * example `decision/<slug>` for a Decision ingested by `docs sync`. Null for
   * items Arcadia raised itself, which have no checked-in document to write
   * an answer back to. The column has always been selected by `ri.*`; it was
   * simply never declared, so the approval path could not see that some items
   * do have an authoritative document and some do not (Issue #351).
   */
  doc_ref: string | null;
}

export interface ReviewFeedback {
  id: string;
  review_id: string;
  review_slug: string;
  source_input: string | null;
  proposed_interpretation: string | null;
  feedback_type: string;
  raw_reply: string;
  created_at: string;
}

export interface AskFeedback {
  id: string;
  ask_request_id: string;
  decision: AskFeedbackDecision;
  note: string | null;
  source_ingress: string | null;
  created_at: string;
}

export interface CreateAskFeedbackInput {
  askRequestId: string;
  decision: AskFeedbackDecision;
  note?: string | null;
  sourceIngress?: string | null;
}

export type IntakeClassification =
  | "ExecutionRequest"
  | "ReviewResponse"
  | "ClarificationResponse"
  | "ArcadiaFeedback"
  | "BugReport"
  | "Idea"
  | "Question"
  | "IncubatingThought";

export interface BackBurnerItem {
  id: string;
  original_input: string;
  ingress_source: string;
  classification: IntakeClassification;
  confidence: number;
  reason: string;
  status: BackBurnerStatus;
  suggested_next_step: string | null;
  created_at: string;
  updated_at: string;
  promoted_at: string | null;
  promoted_work_item_id: string | null;
  surface_kind: BackBurnerSurfaceKind | null;
  surface_date: string | null;
  surface_dependency_work_item_id: string | null;
  surface_dependency_status: WorkItemStatus | null;
  surface_predicate: string | null;
  project_id: string | null;
  source_ref: string | null;
  facet_tags_json: string | null;
  ask_request_id: string | null;
  capture_id: string | null;
}

export interface ApprovalGate {
  id: string;
  gate_type: ApprovalGateType;
  reason: string;
  work_item_id: string | null;
  plan_id: string | null;
  plan_step_id: string | null;
  status: ApprovalGateStatus;
  created_at: string;
  updated_at: string;
}

export interface CodexInvocation {
  id: string;
  purpose: CodexInvocationPurpose;
  agent_profile: string;
  workspace_scope: string;
  command: string;
  prompt_path: string;
  jsonl_output_path: string;
  final_message_path: string;
  status: CodexInvocationStatus;
  work_item_id: string | null;
  plan_id: string | null;
  plan_step_id: string | null;
  run_id: string | null;
  execution_profile_json: string | null;
  provider_mapping_id: string | null;
  provider_binding_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface CodexTask {
  id: string;
  source: string;
  source_task_id: string;
  title: string;
  status: string;
  url: string | null;
  summary: string | null;
  codex_updated_at: string | null;
  project_id: string | null;
  milestone_id: string | null;
  mission_log_id: string | null;
  last_observed_at: string;
  created_at: string;
  updated_at: string;
}

export interface CodexTaskSummary extends CodexTask {
  project_name: string | null;
  milestone_title: string | null;
  mission_log_path: string | null;
}

export interface ProjectSummary extends Project {
  outcome: string | null;
  current_milestone: string | null;
  current_milestone_id: string | null;
  next_action: string | null;
  work_classification: WorkClassification | null;
  responsibility: WorkClassification | null;
  expected_artifact: string | null;
}

export interface WorkItemSummary extends WorkItem {
  project_name: string | null;
  milestone_title: string | null;
  responsibility: WorkClassification;
}

export interface ExecutionPlanStepSummary extends ExecutionPlanStep {
  skill_name: string;
}

export interface ExecutionPlanSummary extends ExecutionPlan {
  steps: ExecutionPlanStepSummary[];
}

export interface ExecutionRunStepSummary extends ExecutionRunStep {
  plan_step_title: string;
  executor_type: ExecutorType;
}

export interface ExecutionRunSummary extends ExecutionRun {
  project_id: string | null;
  project_name: string | null;
  work_item_title: string;
  plan_summary: string;
  mission_log_path: string | null;
  steps: ExecutionRunStepSummary[];
  artifacts: ArtifactSummary[];
}

export interface MissionLogSummary extends MissionLog {
  project_name: string | null;
  milestone_title: string | null;
}

export interface ArtifactSummary extends Artifact {
  project_name: string | null;
  work_item_title: string | null;
}

export interface AskRequestSummary extends AskRequest {
  work_item_title: string | null;
  plan_summary: string | null;
}

export interface ReviewItemSummary extends ReviewItem {
  project_name: string | null;
  project_slug?: string | null;
  project_goal: string | null;
  project_outcome: string | null;
  work_item_title: string | null;
  plan_summary: string | null;
  resulting_ask_work_item_title: string | null;
  artifact_title: string | null;
  artifact_path: string | null;
  codex_prompt_path: string | null;
  codex_final_message_path: string | null;
}

export interface BackBurnerItemSummary extends BackBurnerItem {
  promoted_work_item_title: string | null;
  /**
   * Title of the Action a dependency condition waits on. A surface condition is
   * only legible if it names what it is waiting for; an opaque work item id
   * tells the operator nothing about why the item is still shelved.
   */
  surface_dependency_title: string | null;
  project_name: string | null;
  project_slug: string | null;
  surface_condition: BackBurnerSurfaceCondition;
  surface_fired: boolean;
  surface_warning: string | null;
  effective_status: BackBurnerStatus;
  facet_tags: BackBurnerFacetTag[];
}

export type BackBurnerSurfaceCondition =
  | { kind: "manual" }
  | { kind: "date"; date: string }
  | { kind: "dependency"; workItemId: string; status: WorkItemStatus }
  | { kind: "predicate"; name: string };

/**
 * The durable record `arcadia defect` writes: the Back Burner intake item every
 * surface already lists, plus the deterministic metadata defect triage needs —
 * a content fingerprint (which makes an exact retry idempotent), the repository
 * revision the report was filed against, and the reporter's optional evidence.
 */
export interface DefectSignal {
  id: string;
  back_burner_item_id: string;
  project_id: string | null;
  source: string;
  fingerprint: string;
  repository_revision: string | null;
  evidence_json: string;
  created_at: string;
  updated_at: string;
}

export interface DefectSignalSummary extends DefectSignal {
  /** The report's original text, read from its Back Burner item. */
  summary: string;
  project_name: string | null;
  project_slug: string | null;
  evidence: string[];
}

export interface CreateDefectSignalInput {
  summary: string;
  source: string;
  projectId?: string | null;
  repositoryRevision?: string | null;
  evidence?: string[];
}

export interface QueueGroups {
  inbox: WorkItemSummary[];
  work_queue: WorkItemSummary[];
  requires_review: WorkItemSummary[];
  blocked: WorkItemSummary[];
}

export type ArtifactGroups = Record<ArtifactStatus, ArtifactSummary[]>;

export interface StatusReportData {
  workspacePath: string;
  generatedAt: string;
  projects: ProjectSummary[];
  queues: QueueGroups;
  requiresReviewItems: WorkItemSummary[];
  autonomousItems: WorkItemSummary[];
  agentItems: WorkItemSummary[];
  blockedItems: WorkItemSummary[];
  recentlyCompletedWorkItems: WorkItemSummary[];
  recentMissionLogs: MissionLogSummary[];
  upcomingArtifacts: ArtifactSummary[];
  artifactsByStatus: ArtifactGroups;
}

export interface ReviewWindow {
  since: string;
  until: string;
}

export interface SuggestedNextAction {
  sourceType: "project" | "work_item" | "artifact";
  sourceId: string;
  title: string;
  nextAction: string;
}

export interface WeeklyReviewData {
  workspacePath: string;
  generatedAt: string;
  window: ReviewWindow;
  /**
   * The Project this review covers, or `null` for the whole workspace.
   *
   * A per-Project review answers "did this move this week", which the pooled
   * workspace report cannot: one busy Project hides four stalled ones.
   */
  project: { id: string; name: string; slug: string } | null;
  completedWorkItems: WorkItemSummary[];
  missionLogs: MissionLogSummary[];
  blockedItems: WorkItemSummary[];
  requiresReviewItems: WorkItemSummary[];
  autonomousItems: WorkItemSummary[];
  agentItems: WorkItemSummary[];
  artifactItems: ArtifactSummary[];
  projectsWithoutOpenNextActions: ProjectSummary[];
  suggestedNextActions: SuggestedNextAction[];
}

export interface CreateProjectInput {
  name: string;
  mission: string;
  goal?: string;
  status: ProjectStatus;
  currentMilestone: string;
  nextAction: string;
  /** Verbatim source intent for the initial Action; defaults to nextAction. */
  rawInput?: string;
  expectedArtifact?: string;
  workClassification: WorkClassification;
}

export interface UpsertProjectInput extends Pick<CreateProjectInput, "name" | "mission" | "status">, Partial<Omit<CreateProjectInput, "name" | "mission" | "status">> {
  id?: string;
  /** The short name for a new row; made from the name when absent. An existing row keeps its own. */
  slug?: string;
}

export interface UpdateProjectInput {
  status?: ProjectStatus;
  mission?: string;
  goal?: string | null;
}

export interface UpsertProjectMetadataInput {
  projectId: string;
  aliases?: string[];
  repoPath?: string | null;
  repositoryUrl?: string | null;
  projectTemplate?: string | null;
  generatorSkill?: string | null;
  deploymentTarget?: string | null;
  buildAgent?: string | null;
  stagingUrl?: string | null;
  statusSummary?: string | null;
  validationCommands?: string[];
}

export interface ObservedCodexTaskInput {
  source: "local_goal" | "cloud_task";
  sourceTaskId: string;
  title: string;
  status: string;
  url?: string | null;
  summary?: string | null;
  codexUpdatedAt?: string | null;
}

export interface AssociateCodexTaskInput {
  taskId: string;
  projectId: string;
  milestoneId?: string | null;
}

export interface CreateWorkItemInput {
  projectId?: string | null;
  /** Capture provenance when the Action is created before its Ask receipt. */
  captureId?: string | null;
  milestoneId?: string | null;
  title: string;
  rawInput: string;
  queue: QueueName;
  workClassification: WorkClassification;
  nextAction: string;
  expectedArtifact?: string;
  status?: WorkItemStatus;
  /**
   * Clarify-step state at intake. `capture` passes `unclarified`; omit it for
   * paths that create an Action from an already-decided next action.
   */
  clarificationStatus?: string;
  /** The Action this one decomposes, for subtasks created by `work add-subtask`. */
  parentWorkItemId?: string | null;
  /** Vendor-neutral execution requirement JSON; `null` clears it. */
  executionRequirementJson?: string | null;
  /** Declared acceptance criteria as a JSON string array; `null` clears it. */
  acceptanceCriteriaJson?: string | null;
}

export interface UpdateWorkItemInput {
  /** Remainder Action doc refs this Action was split into, as a JSON string array; `null` clears it. */
  splitIntoJson?: string | null;
  /** The Action's declared reason, mirrored from a plan's `why`; `null` clears it. */
  why?: string | null;
  queue?: string;
  workClassification?: string;
  nextAction?: string;
  status?: string;
  /** Coarse time cost; `null` clears it. See src/orientation/effort.ts. */
  effort?: string | null;
  /** `null` clears it. */
  expectedArtifact?: string | null;
  /** Clarify-step state (unclarified|clarified|question_open); `null` clears it. */
  clarificationStatus?: string | null;
  /** Which kind of gap blocks clarification; `null` clears it. */
  gapType?: string | null;
  /** The one question whose answer unblocks the Action; `null` clears it. */
  openQuestion?: string | null;
  /** What justified the clarification verdict; `null` clears it. */
  clarificationSource?: string | null;
  /** Trust in the clarification verdict (high|medium|low); `null` clears it. */
  confidence?: string | null;
  /** Re-parent this Action, or `null` to promote it back to top-level. */
  parentWorkItemId?: string | null;
  /** Vendor-neutral execution requirement JSON; `null` clears it. */
  executionRequirementJson?: string | null;
  /** Declared acceptance criteria as a JSON string array; `null` clears it. */
  acceptanceCriteriaJson?: string | null;
  /** Declared route (`build` or `plan-run`); `null` clears it. */
  executionRoute?: string | null;
}

export interface UpdateArtifactInput {
  status?: string;
  path?: string | null;
  title?: string;
  artifactType?: string;
}

export interface CreateMissionLogInput {
  id?: string;
  projectId?: string | null;
  milestoneId?: string | null;
  workPerformed: string;
  result: string;
  blockers?: string;
  nextAction: string;
  artifactImpact?: string;
  markdownPath: string;
}

export interface CreateArtifactInput {
  projectId?: string | null;
  workItemId?: string | null;
  title: string;
  artifactType: string;
  status?: ArtifactStatus;
  path?: string | null;
}

export interface CreateAskRequestInput {
  id?: string;
  /** The capture envelope this Ask came from, so its outcome stays traceable. */
  captureId?: string | null;
  rawRequest: string;
  resolvedIntent: string;
  registryVersion: number;
  outputKind: string;
  stewardshipJson?: string | null;
  workItemId?: string | null;
  planId?: string | null;
  promptPacketPath?: string | null;
  status: AskRequestStatus;
  recurrenceFlag?: boolean;
  planningFlag?: boolean;
  suppressedReason?: string | null;
  confidence?: string | null;
}

export interface CreateReviewItemInput {
  askRequestId?: string | null;
  workItemId?: string | null;
  planId?: string | null;
  projectId?: string | null;
  artifactId?: string | null;
  codexInvocationId?: string | null;
  decisionNeeded: string;
  recommendation?: string | null;
  sourceInput: string;
  proposedAction: string;
  resolvedIntent: string;
  confidenceLabel: string;
  confidence: number;
  missingFields?: string[];
  context?: Record<string, unknown>;
}

export interface CreateReviewFeedbackInput {
  reviewId: string;
  reviewSlug: string;
  sourceInput?: string | null;
  proposedInterpretation?: string | null;
  feedbackType: string;
  rawReply: string;
}

export interface CreateBackBurnerItemInput {
  /** The Ask request that shelved this item, when it came from an Ask. */
  askRequestId?: string | null;
  originalInput: string;
  ingressSource: string;
  classification: IntakeClassification;
  confidence: number;
  reason: string;
  status?: BackBurnerStatus;
  suggestedNextStep?: string | null;
  surfaceCondition?: BackBurnerSurfaceCondition | null;
  projectId?: string | null;
  sourceRef?: string | null;
  facetTags?: BackBurnerFacetTag[];
}

export interface UpdateBackBurnerItemInput {
  status?: BackBurnerStatus;
  promotedWorkItemId?: string | null;
}

export interface CreateApprovalGateInput {
  gateType: ApprovalGateType;
  reason: string;
  workItemId?: string | null;
  planId?: string | null;
  planStepId?: string | null;
  status?: ApprovalGateStatus;
}

export interface CreateCodexInvocationInput {
  id?: string;
  purpose: CodexInvocationPurpose;
  agentProfile: string;
  workspaceScope: string;
  command: string;
  promptPath: string;
  jsonlOutputPath: string;
  finalMessagePath: string;
  status?: CodexInvocationStatus;
  workItemId?: string | null;
  planId?: string | null;
  planStepId?: string | null;
  runId?: string | null;
  executionProfileJson?: string | null;
  providerMappingId?: string | null;
  providerBindingId?: string | null;
}

export interface CreatedProjectBundle {
  project: Project;
  milestone: Milestone;
  workItem: WorkItem;
  artifact: Artifact | null;
}
