#!/usr/bin/env node
import { runSpendCheckCommand } from "./commands/spend.js";
import { registerLoopCommands } from "./commands/loop.js";
import { registerAssetCommands } from "./commands/asset.js";
import { registerBackupCommands } from "./commands/backup.js";
import { registerDraftReportCommands } from "./commands/draftReport.js";
import { registerBugCommand } from "./commands/bug.js";
import { registerLocalCommands } from "./commands/local.js";
import { spendExitCode } from "./spend/spendCheck.js";
import { runProviderUsageCommand } from "./commands/providerUsage.js";
import { runRunConsumeCommand } from "./commands/runConsume.js";
import { runRolesCommand, renderRolesSuccess, runRoleBriefCommand, renderRoleBriefSuccess } from "./commands/roles.js";
import { runRecurringScheduleCommand, renderRecurringScheduleSuccess } from "./commands/recurringSchedule.js";
import * as dotenv from "dotenv";

dotenv.config();

import { chmodSync, closeSync, constants as fsConstants, existsSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { Command, CommanderError, Option } from "commander";
import {
  renderArtifactCreateSuccess,
  renderArtifactListSuccess,
  renderArtifactValidatePlanningSuccess,
  renderArtifactUpdateSuccess,
  runArtifactCreateCommand,
  runArtifactValidatePlanningCommand,
  runArtifactListCommand,
  runArtifactUpdateCommand
} from "./commands/artifact.js";
import { renderAskSuccess, runAskCommand } from "./commands/ask.js";
import { runDirectionCaptureCommand } from "./commands/directions.js";
import { renderAskCorrectSuccess, runAskCorrectCommand } from "./commands/askCorrect.js";
import { renderAskCoverageSuccess, runAskCoverageCommand } from "./commands/askCoverage.js";
import { renderAskReportSuccess, runAskReportCommand } from "./commands/askReport.js";
import { renderAskTrailSuccess, runAskShowCommand, runAskTrailCommand } from "./commands/askTrail.js";
import {
  renderNativeMailStatusSuccess,
  runNativeMailAckCommand,
  runNativeMailDisposeCommand,
  runNativeMailVerifyCommand,
  runNativeMailSendCommand,
  runNativeMailInboxCommand,
  runNativeMailReportCommand,
  runNativeMailStatusCommand,
  runNativeMailOverdueCommand,
  renderNativeMailOverdueSuccess,
  runNativeMailRelayCommand,
  renderNativeMailRelaySuccess,
  runNativeMailTimingCommand,
  renderNativeMailTimingSuccess,
  runNativeMailConsumeCommand,
  runNativeMailRecipientStateCommand,
  type NativeMailConsumeOptions,
  type NativeMailRecipientStateOptions,
  type NativeMailAckOptions,
  type NativeMailDisposeOptions,
  type NativeMailVerifyOptions,
  type NativeMailSendOptions,
  type NativeMailInboxOptions,
  type NativeMailReportOptions,
  type NativeMailStatusOptions,
  type NativeMailOverdueOptions,
  type NativeMailRelayOptions,
  type NativeMailTimingOptions
} from "./commands/nativeMail.js";
import { renderHostAuditPreviewSuccess, runHostAuditPreviewCommand } from "./commands/auditPreview.js";
import { renderAskRuleTestSuccess, runAskRuleTestCommand } from "./commands/askRule.js";
import {
  renderAgentAskContractSuccess,
  renderAgentAskDraftSuccess,
  renderAgentAskNotificationSentSuccess,
  renderAgentAskNotificationsSuccess,
  renderAgentAskPendingSuccess,
  renderAgentAskPreviewSuccess,
  renderAgentAskSettleSuccess,
  runAgentAskContractCommand,
  runAgentAskDraftCommand,
  runAgentAskNotificationSentCommand,
  runAgentAskNotificationsCommand,
  runAgentAskPendingCommand,
  runAgentAskPreviewCommand,
  runAgentAskSettleCommand,
  renderAgentAskVisionSuccess,
  runAgentAskVisionCommand,
  type AgentAskVisionOptions
} from "./commands/agentAsk.js";
import { ARCADIA_VISION_SOURCES } from "./ask/visionRecovery.js";
import { renderOperatorActionSettleAskSuccess, runOperatorActionSettleAskCommand } from "./commands/operatorAction.js";
import { runStartRunDeriveCommand } from "./commands/startRunDerive.js";
import { renderStartRunPinsSuccess, renderStartRunReadinessSuccess, renderStartRunSignInSuccess, runStartRunDayEvidenceCommand, runStartRunGrantStatusCommand, runStartRunStandingPinsCommand,runStartRunReadinessCommand, runStartRunDayPinsCommand, runStartRunGateCheckCommand, runStartRunHoldCommand, runStartRunPinsCommand, runStartRunSignInCommand, runStartRunUnholdCommand } from "./commands/startRun.js";
import { renderActionSettleSuccess, runActionSettleCommand } from "./commands/actionSettle.js";
import {
  renderPingPendingSuccess,
  renderPingSendSuccess,
  renderPingSentSuccess,
  runPingPendingCommand,
  runPingSendCommand,
  runPingSentCommand
} from "./commands/ping.js";
import {
  renderCoordinatorAcceptSuccess,
  renderCoordinatorCapsuleSuccess,
  renderCoordinatorNoteSuccess,
  renderCoordinatorRenewSuccess,
  renderCoordinatorRelaySessionsSuccess,
  runCoordinatorRelaySessionsCommand,
  runCoordinatorRenewCommand,
  renderCoordinatorSubscribeSuccess,
  renderCoordinatorVerifySuccess,
  runCoordinatorAcceptCommand,
  runCoordinatorRegisterCommand,
  runCoordinatorStandDownCommand,
  renderCoordinatorSessionBindSuccess,
  renderCoordinatorStandDownSuccess,
  runCoordinatorCapsuleCommand,
  runCoordinatorNoteCommand,
  runCoordinatorSubscribeCommand,
  runCoordinatorVerifyCommand
} from "./commands/coordinator.js";
import {
  renderOperatorInteractionListSuccess,
  renderOperatorInteractionRecordSuccess,
  runOperatorInteractionListCommand,
  runOperatorInteractionRecordCommand
} from "./commands/operatorInteraction.js";
import { LIVENESS_DEFAULT_STALE_SECONDS } from "./commands/productionLiveness.js";
import {
  renderKeeperHeartbeatSuccess,
  renderProductionLivenessTimerSuccess,
  runKeeperHeartbeatCommand,
  runProductionLivenessTimerCommand
} from "./commands/productionMomentum.js";
import {
  KEEPER_DEFAULT_MODEL,
  renderKeeperStartSuccess,
  renderKeeperStatusSuccess,
  renderKeeperStopSuccess,
  runKeeperStartCommand,
  runKeeperStatusCommand,
  runKeeperStopCommand
} from "./commands/keeper.js";
import {
  KEEPER_DEFAULT_GRACE_MINUTES,
  KEEPER_DEFAULT_HEARTBEAT_MINUTES,
  KEEPER_MAX_HEARTBEAT_MINUTES,
  MOMENTUM_DEFAULT_IDLE_MINUTES
} from "./production/momentumWatch.js";
import { DUTY_READY_FLOOR_DEFAULT } from "./production/dutyAlarms.js";
import { renderProductionIdleFrontSuccess, runProductionIdleFrontCommand } from "./commands/productionIdleFront.js";
import { renderProductionOvernightReportSuccess, runProductionOvernightReportCommand } from "./commands/productionOvernight.js";
import { renderCoordinatorBudgetSuccess, runCoordinatorBudgetCommand } from "./commands/coordinatorBudget.js";
import {
  renderBackBurnerArchiveSuccess,
  renderBackBurnerListSuccess,
  renderBackBurnerPromoteSuccess,
  renderBackBurnerShowSuccess,
  runBackBurnerArchiveCommand,
  runBackBurnerListCommand,
  runBackBurnerPromoteCommand,
  runBackBurnerShowCommand
} from "./commands/backBurner.js";
import {
  renderDefectIntakeSuccess,
  renderDefectListSuccess,
  renderDefectShowSuccess,
  runDefectIntakeCommand,
  runDefectListCommand,
  runDefectShowCommand
} from "./commands/defect.js";
import { renderDesignCheckSuccess, runDesignCheckCommand } from "./commands/design.js";
import { renderWayLookupSuccess, runWayLookupCommand } from "./commands/wayLookup.js";
import {
  renderLearnCaptureSuccess,
  renderLearnImportSuccess,
  renderLearnRestoreSuccess,
  renderLearnSearchSuccess,
  renderLearnShowSuccess,
  runLearnCacheMaintainCommand,
  runLearnCaptureCommand,
  runLearnCorrectCommand,
  runLearnExportCommand,
  runLearnImportNotesCommand,
  runLearnImportHistoryCommand,
  runLearnRestoreCommand,
  runLearnSearchCommand,
  runLearnShowCommand,
  lessonPayloadHash,
  serializedLessonExport
} from "./commands/learn.js";
import {
  renderCapacityAttestSuccess,
  renderCapacityStatusSuccess,
  runCapacityAttestCommand,
  runCapacityStatusCommand
} from "./commands/capacity.js";
import {
  renderProductionPreviewSuccess,
  renderProductionReactivatePreviewSuccess,
  renderProductionResetRepairBudgetSuccess,
  renderProductionStatusSuccess,
  renderProductionTransitionSuccess,
  runProductionActivateCommand,
  runProductionDeactivateCommand,
  runProductionPreviewCommand,
  runProductionReactivateCommand,
  runProductionReactivatePreviewCommand,
  runProductionResetRepairBudgetCommand,
  runProductionStatusCommand,
  runProductionFreezeCheckCommand,
  renderProductionFreezeCheckSuccess,
  runProductionRuntimeCheckCommand,
  renderProductionRuntimeCheckSuccess
} from "./commands/production.js";
import {
  renderScheduleClassifySuccess,
  renderScheduleDiscoverSuccess,
  renderScheduleGitHubLinkSuccess,
  renderScheduleLogSuccess,
  renderSchedulePrioritizeSuccess,
  renderScheduleReconcileSuccess,
  renderScheduleResumeSuccess,
  renderScheduleStatusSuccess,
  runScheduleClassifyCommand,
  runScheduleDiscoverCommand,
  runScheduleGitHubLinkCommand,
  runScheduleLogCommand,
  runSchedulePrioritizeCommand,
  runScheduleReconcileCommand,
  runScheduleResumeCommand,
  runScheduleStatusCommand
} from "./commands/schedule.js";
import {
  renderFeedbackListSuccess,
  renderFeedbackRecordSuccess,
  runFeedbackListCommand,
  runFeedbackRecordCommand
} from "./commands/feedback.js";
import {
  renderBlogConfigureSiteSuccess,
  renderBlogCreateIdeaSuccess,
  renderBlogDraftPostSuccess,
  renderBlogPrepareScheduleSuccess,
  renderBlogReviewSuccess,
  renderBlogSitesSuccess,
  runBlogConfigureSiteCommand,
  runBlogCreateIdeaCommand,
  runBlogDraftPostCommand,
  runBlogPrepareScheduleCommand,
  runBlogReviewCommand,
  runBlogSitesCommand
} from "./commands/blog.js";
import { renderCaptureSuccess, runCaptureCommand } from "./commands/capture.js";
import {
  renderCodexAssociateSuccess,
  renderCodexListSuccess,
  runCodexAssociateCommand,
  runCodexListCommand,
  runCodexSyncCommand
} from "./commands/codex.js";
import {
  renderAttentionSuccess,
  renderDashboardRunsSuccess,
  renderDashboardSnapshotSuccess,
  runAttentionCommand,
  runDashboardRunsCommand,
  runDashboardSnapshotCommand
} from "./commands/dashboard.js";
import {
  renderAdvanceQueueSuccess,
  renderAdvanceQueueReorderSuccess,
  renderAdvanceQueueMakeNextSuccess,
  renderAdvanceSuccess,
  renderSessionShowSuccess,
  renderSessionPreviewLaunchSuccess,
  renderSessionLaunchSuccess,
  runAdvanceCommand,
  runAdvanceQueueCommand,
  runAdvanceQueueArrangeCommand,
  runAdvanceQueueMakeNextCommand,
  runAdvanceQueueReorderCommand,
  runAdvanceQueueUndoCommand,
  runSessionShowCommand,
  runSessionReconcileCommand,
  renderSessionReconcileSuccess,
  runSessionPreviewLaunchCommand,
  runSessionLaunchCommand
} from "./commands/advance.js";
import {
  renderSessionDisposeRecoverySuccess,
  renderSessionPreviewDisposeRecoverySuccess,
  runSessionDisposeRecoveryCommand,
  runSessionPreviewDisposeRecoveryCommand
} from "./commands/recoveryDisposition.js";
import { renderSessionRetireHandoffSuccess, runSessionRetireHandoffCommand } from "./commands/handoffRetirement.js";
import { confirmOperatorLaunchAtTerminal, refuseInsideArcadiaSession, type OperatorLaunchSource } from "./sessions/operatorLaunch.js";
import { runAssessPrBlastRadiusCommand, renderAssessPrBlastRadiusSuccess } from "./commands/prBlastRadius.js";
import { renderPrCodeReviewSuccess, renderPrDeclineFindingSuccess, runPrCodeReviewCommand, runPrDeclineFindingCommand } from "./commands/prCodeReview.js";
import {
  renderDogfoodAskSuccess,
  renderDogfoodInitSuccess,
  runDogfoodAskCommand,
  runDogfoodInitCommand,
  runDogfoodReviewApproveCommand,
  runDogfoodReviewCommand,
  runDogfoodReviewDeferCommand,
  runDogfoodReviewRejectCommand,
  runDogfoodReviewShowCommand,
  runDogfoodStatusCommand
} from "./commands/dogfood.js";
import {
  renderIdentityResolveSuccess,
  renderIdentityRosterSuccess,
  runIdentityResolveCommand,
  runIdentityRosterCommand
} from "./commands/identity.js";
import { renderInboxImportSuccess, runInboxAddCommand, runInboxImportCommand } from "./commands/inbox.js";
import { renderInitSuccess, runInitCommand } from "./commands/init.js";
import {
  renderIngressActivitySuccess,
  renderIngressProcessSuccess,
  runIngressCaptureCommand,
  runIngressDescribeCommand,
  runIngressActivityCommand,
  runIngressListCommand,
  runIngressProcessCommand,
  runIngressRecoverCommand,
  renderIngressRecoverSuccess
} from "./commands/ingress.js";
import { runRuntimeCommand, renderRuntimeSuccess } from "./commands/runtime.js";
import {
  renderIngressServiceDoctorSuccess,
  renderIngressServiceStatusSuccess,
  renderIngressServiceTickSuccess,
  runIngressServiceDoctorCommand,
  runIngressServiceInstallCommand,
  runIngressServiceStatusCommand,
  runIngressServiceTickCommand,
  runIngressServiceUninstallCommand
} from "./commands/ingressService.js";
import {
  renderExperimentBriefSuccess,
  runExperimentBriefCommand
} from "./commands/experiment.js";
import { runLogCreateCommand } from "./commands/log.js";
import { renderGoSuccess, runGoCommand } from "./commands/go.js";
import { assertPreparedDispatchAdmission } from "./sessions/dispatchAdmission.js";
import { resolveReadyWorkspace } from "./cli/workspace.js";
import { SESSION_AGENTS, type SessionAgent } from "./sessions/index.js";
import {
  formatSessionTitle,
  SESSION_TITLE_KINDS,
  SESSION_TITLE_RELATIONS,
  SESSION_TITLE_STATES,
  type SessionTitleKind,
  type SessionTitleRelation,
  type SessionTitleState
} from "./sessions/sessionTitle.js";
import {
  renderGoBrokerEnsureSuccess,
  renderGoBrokerInstallSuccess,
  renderGoBrokerStatusSuccess,
  runGoBrokerEnsureCommand,
  runGoBrokerInstallCommand,
  runGoBrokerStatusCommand
} from "./commands/goBrokerInstall.js";
import {
  renderMilestoneCompleteSuccess,
  renderMilestoneCreateSuccess,
  renderMilestoneListSuccess,
  runMilestoneCompleteCommand,
  runMilestoneCreateCommand,
  runMilestoneListCommand
} from "./commands/milestone.js";
import { renderMemorySyncSuccess, runMemorySyncCommand } from "./commands/memory.js";
import { renderLivingSystemSyncSuccess, runLivingSystemSyncCommand } from "./livingSystem/sync.js";
import {
  renderProjectCreateSuccess,
  renderProjectImportSuccess,
  renderProjectListSuccess,
  renderProjectMetadataSuccess,
  renderProjectPrepareSuccess,
  renderProjectReplySuccess,
  renderProjectSetupContextAllSuccess,
  renderProjectSetupContextSuccess,
  renderProjectShowSuccess,
  renderProjectUpdateSuccess,
  runProjectCreateCommand,
  runProjectImportCommand,
  runProjectListCommand,
  runProjectMetadataCommand,
  runProjectPrepareCommand,
  runProjectReplyCommand,
  runProjectSetupContextAllCommand,
  runProjectSetupContextCommand,
  runProjectShowCommand,
  runProjectUpdateCommand
} from "./commands/project.js";
import { renderQueueSuccess, runQueueCommand } from "./commands/queue.js";
import { renderReportStatusSuccess, runReportStatusCommand } from "./commands/report.js";
import {
  renderReviewRequiredSuccess,
  renderReviewDecisionSuccess,
  renderReviewOpenSuccess,
  renderReviewFlagAgentSuccess,
  renderReviewReassessSuccess,
  renderReviewShowSuccess,
  renderReviewWeeklySuccess,
  runReviewDeferCommand,
  runReviewOpenCommand,
  runReviewFlagAgentCommand,
  runReviewReassessCommand,
  runReviewRejectCommand,
  runReviewAnswerCommand,
  runReviewRequiredCommand,
  runReviewShowCommand,
  runReviewWeeklyCommand
} from "./commands/review.js";
import {
  renderQaListSuccess,
  renderQaEffectivenessSuccess,
  renderQaPrReviewSuccess,
  renderQaRecordSuccess,
  runQaListCommand,
  runQaEffectivenessCommand,
  runQaPrReviewCommand,
  runQaRecordCommand,
  runQaRefreshCommand,
  runQaStatusCommand,
  runQaFetchCommand,
  runQaRestartCommand,
  runQaSwitchCommand,
  runQaVerdictCommand,
  renderQaRefreshSuccess,
  renderQaStatusSuccess,
  renderQaFetchSuccess,
  renderQaRestartSuccess,
  renderQaSwitchSuccess,
  renderQaVerdictSuccess
} from "./commands/qa.js";
import {
  renderProofTargetCheckSuccess,
  renderProofTargetListSuccess,
  runProofTargetCheckCommand,
  runProofTargetListCommand
} from "./commands/proofTargets.js";
import {
  renderRebusterConfigureSuccess,
  renderRebusterCreateRebusSuccess,
  renderRebusterIngestEventSuccess,
  renderRebusterStatusSuccess,
  runRebusterConfigureCommand,
  runRebusterCreateRebusCommand,
  runRebusterIngestEventCommand,
  runRebusterStatusCommand
} from "./commands/rebuster.js";
import {
  renderRunListSuccess,
  renderRunRetrySuccess,
  renderRunShowSuccess,
  runRunListCommand,
  runRunRetryCommand,
  runRunShowCommand
} from "./commands/run.js";
import { renderStatusSuccess, runStatusCommand } from "./commands/status.js";
import {
  renderIntelligenceImageSmokeSuccess,
  renderIntelligenceListJobsSuccess,
  renderIntelligenceSpeechSmokeSuccess,
  renderIntelligenceUsageSuccess,
  runIntelligenceImageSmokeCommand,
  runIntelligenceListJobsCommand,
  runIntelligenceServeCommand,
  runIntelligenceSpeechSmokeCommand,
  runIntelligenceUsageCommand
} from "./commands/intelligence.js";
import {
  renderIntelligenceNarrateSuccess,
  runIntelligenceNarrateCommand
} from "./commands/narrate.js";
import {
  renderOrientationEntryListSuccess,
  renderOrientationEntrySuccess,
  renderOrientationPacketComposeSuccess,
  renderOrientationPacketExportSuccess,
  renderOrientationCapacityClearSuccess,
  renderOrientationCapacityShowSuccess,
  renderOrientationCapacitySuccess,
  renderOrientationFitsSuccess,
  renderOrientationPacketListSuccess,
  renderOrientationPacketMarkSentSuccess,
  renderOrientationReplySuccess,
  renderOrientationTimelineSuccess,
  runOrientationCapacityClearCommand,
  runOrientationCapacitySetCommand,
  runOrientationCapacityShowCommand,
  runOrientationEntryAddCommand,
  runOrientationEntryCompleteCommand,
  runOrientationEntryConfirmCommand,
  runOrientationEntryDropCommand,
  runOrientationEntryListCommand,
  runOrientationEntryUpdateCommand,
  runOrientationFitsCommand,
  runOrientationPacketComposeCommand,
  runOrientationPacketExportCommand,
  runOrientationPacketListCommand,
  runOrientationPacketMarkSentCommand,
  runOrientationReplyCommand,
  runOrientationTimelineCommand
} from "./commands/orientation.js";
import {
  renderMissionControlFitsSuccess,
  renderMissionControlNodeSuccess,
  renderMissionControlOverviewSuccess,
  renderMissionControlReplySuccess,
  runMissionControlFitsCommand,
  runMissionControlNodeCommand,
  runMissionControlOverviewCommand,
  runMissionControlReplyCommand
} from "./commands/missionControl.js";
import {
  runWorkerInstallCommand,
  runWorkerStartCommand,
  runWorkerStatusCommand,
  runWorkerStopCommand,
  runWorkerUninstallCommand
} from "./commands/worker.js";
import { renderClarifySuccess, runClarifyCommand } from "./commands/clarify.js";
import {
  renderReviewApproveWithClarifySuccess,
  renderReviewResolveReplyWithClarifySuccess,
  runReviewApproveWithClarify,
  runReviewResolveReplyWithClarify
} from "./commands/reviewClarify.js";
import {
  renderDigestComposeSuccess,
  renderDigestExportSuccess,
  renderDigestMarkPostedSuccess,
  renderDigestPreviewSuccess,
  renderDigestRunSuccess,
  renderDigestShowSuccess,
  runDigestComposeCommand,
  runDigestExportCommand,
  runDigestMarkPostedCommand,
  runDigestPreviewCommand,
  runDigestRunCommand,
  runDigestShowCommand
} from "./commands/digest.js";
import { renderDocsSyncSuccess, runDocsSyncCommand } from "./commands/docs.js";
import {
  renderDecisionApproveSuccess,
  renderDecisionListSuccess,
  renderDecisionNewSuccess,
  renderDecisionReverseSuccess,
  renderDecisionValidateSuccess,
  runDecisionApproveCommand,
  runDecisionListCommand,
  runDecisionNewCommand,
  runDecisionReverseCommand,
  runDecisionValidateCommand
} from "./commands/decision.js";
import {
  renderNextHistorySuccess,
  renderNextReadySuccess,
  renderNextSuccess,
  runNextCommand,
  runNextHistoryCommand,
  runNextReadyCommand
} from "./commands/next.js";
import { renderTodoSuccess, runTodoCommand } from "./commands/todo.js";
import { renderDocketSuccess, runDocketCommand } from "./commands/docket.js";
import { renderPlanCloseOutSuccess, runPlanCloseOutCommand } from "./commands/planCloseOut.js";
import { renderPlanSelectNextSuccess, runPlanSelectNextCommand } from "./commands/planSelectNext.js";
import { renderTriggersSuccess, runTriggersCommand } from "./commands/triggers.js";
import { renderPlanProgressSuccess, renderPlansSuccess, runPlanProgressCommand, runPlansCommand } from "./commands/plans.js";
import {
  renderTidyListSuccess,
  renderTidySuccess,
  renderTidyUndoSuccess,
  runTidyCommand,
  runTidyListCommand,
  runTidyUndoCommand
} from "./commands/tidy.js";
import { DEFAULT_QUARANTINE_DAYS, renderTidyProjectsSuccess, runTidyProjectsCommand } from "./commands/tidyProjects.js";
import { purgeTidyQuarantine, slimTidyQuarantine } from "./git/quarantine.js";
import { renderPushUnpushedSuccess, runPushUnpushedCommand } from "./commands/pushUnpushed.js";
import {
  renderOperatorTaskCloseSuccess,
  renderOperatorTaskDeclineSuccess,
  renderOperatorTaskEvidenceSuccess,
  renderOperatorTaskListSuccess,
  renderOperatorTaskRaiseSuccess,
  renderOperatorTaskShowSuccess,
  runOperatorTaskCloseCommand,
  runOperatorTaskDeclineCommand,
  runOperatorTaskEvidenceCommand,
  runOperatorTaskListCommand,
  runOperatorTaskRaiseCommand,
  runOperatorTaskShowCommand
} from "./commands/operatorTasks.js";
import { renderPortfolioSuccess, runPortfolioCommand } from "./commands/portfolio.js";
import { renderNowSuccess, runNowCommand } from "./commands/now.js";
import { renderJourneySuccess, runJourneyCommand } from "./commands/journey.js";
import { renderPathSuccess, runPathCommand } from "./commands/path.js";
import {
  renderWorkResolveQuestionSuccess,
  renderWorkShowQuestionSuccess,
  runWorkResolveQuestionCommand,
  runWorkShowQuestionCommand
} from "./commands/workQuestion.js";
import { renderGateSuccess, runGateStatusCommand } from "./commands/gate.js";
import { renderWayPropagateSuccess, renderWayStatusSuccess, runWayPropagateCommand, runWayStatusCommand } from "./commands/way.js";
import {
  renderWorkAddSubtaskSuccess,
  renderWorkArchiveSuccess,
  renderWorkDoneSuccess,
  renderWorkUnarchiveSuccess,
  renderWorkListSuccess,
  renderWorkPlanSuccess,
  renderWorkRunSuccess,
  renderWorkSeedZeroPromptRehearsalPacketsSuccess,
  renderWorkUpdateSuccess,
  runWorkAddSubtaskCommand,
  runWorkArchiveCommand,
  runWorkDoneCommand,
  runWorkUnarchiveCommand,
  runWorkListCommand,
  runWorkPlanCommand,
  runWorkRunCommand,
  runWorkSeedZeroPromptRehearsalPacketsCommand,
  runWorkUpdateCommand
} from "./commands/work.js";
import { renderWorkMergeCheckSuccess, renderWorkMergeOverrideSuccess, renderWorkMonitorSuccess, runWorkMergeCheckCommand, runWorkMergeOverrideCommand, runWorkMonitorCommand } from "./commands/workMonitor.js";
import { renderWorkReservationsSuccess, runWorkReservationsCommand } from "./commands/workReservations.js";
import { renderWorkPullRequestsSuccess, runWorkPullRequestsCommand } from "./commands/workPullRequests.js";
import {
  renderWorkflowListSuccess,
  renderWorkflowMatchSuccess,
  renderWorkflowRunSuccess,
  renderWorkflowRunsSuccess,
  renderWorkflowShowSuccess,
  renderWorkflowValidateSuccess,
  runWorkflowAddCommand,
  runWorkflowListCommand,
  runWorkflowMatchCommand,
  runWorkflowRunCommand,
  runWorkflowRunsCommand,
  runWorkflowRunShowCommand,
  runWorkflowSetEnabledCommand,
  runWorkflowShowCommand,
  runWorkflowValidateCommand
} from "./commands/workflow.js";
import { normalizeError, usageError, validationError } from "./cli/errors.js";
import { enclosingProjectRoot, invocationRoot, resolveInvocationPath } from "./cli/invocation.js";
import { parseDoc } from "./docs/parse.js";
import type { BackBurnerSurfaceCondition } from "./domain/types.js";
import type { BackBurnerFacetTag } from "./domain/constants.js";
import { ORIENTATION_EFFORTS, type OrientationEffort } from "./orientation/types.js";
import { recordCliActivity } from "./activity/recorder.js";
import {
  renderActivityListSuccess,
  renderReportSuccess,
  renderTimeListSuccess,
  renderTimeLogSuccess,
  runActivityListCommand,
  runReportCommand,
  runTimeListCommand,
  runTimeLogCommand
} from "./commands/activity.js";
import {
  renderTimelineNdjson,
  renderTimelineSuccess,
  runTimelineCommand,
  runTimelineFollow,
  type TimelineCommandOptions
} from "./commands/timeline.js";
import { AGENT_TOOLS, WORK_KINDS } from "./timeline/schema.js";
import {
  createFailure,
  createSuccess,
  type CommandSuccess,
  type HumanRenderer,
  wantsJson,
  writeFailure,
  writeSuccess
} from "./cli/response.js";
import { loadUserConfig, readExperimentWorkspace, setDefaultWorkspace, userConfigPath } from "./workspace/config.js";
import { commandKey, guardCommandInvocation, recordsActivity } from "./workspace/experimentGuard.js";
import { renderHostYieldPause, renderHostYieldResume, renderHostYieldStatus, runHostYieldPauseCommand, runHostYieldRenewCommand, runHostYieldResumeCommand, runHostYieldStatusCommand } from "./commands/hostYield.js";
import { runGoContextCommand } from "./commands/goContext.js";
import { FREEZE_OPERATIONS } from "./production/freezeWindow.js";
import { activityErrorCode } from "./activity/errorCodes.js";
import {
  renderLeakCheckSuccess,
  renderWorkspaceGuardSuccess,
  runLeakCheckCommand,
  runWorkspaceGuardCommand
} from "./commands/workspaceExperiment.js";
import { getWorkspacePaths } from "./workspace/paths.js";
import { REQUIRE_INLINE_WORKSPACE_VARIABLE, reportWorkspaceResolution, type WorkspaceResolution, type WorkspaceResolutionReport } from "./workspace/resolve.js";

interface ConfigDefaultWorkspaceData {
  defaultWorkspace: string | null;
  configPath: string;
}

interface WorkspaceResolveData {
  source: WorkspaceResolution["source"];
  workspacePath: string | null;
  detail?: string;
  warning?: string;
  /** True when the resolved workspace is a Decision 0082 experiment workspace. */
  experiment: boolean;
  /** Whether ARCADIA_REQUIRE_INLINE_WORKSPACE is on for this invocation. */
  inlineWorkspaceRequired: boolean;
  /** Set when the mode refused the user config default or the dogfood marker. */
  refused?: WorkspaceResolutionReport["refused"];
}

/**
 * `--file` resolves like `--dir`, except that a blank value stays blank:
 * resolving it would name the invocation directory itself, and the handler
 * could then only report "outside the repository" instead of "no path given".
 */
function resolveAskFileOption(input: string): string {
  return input.trim() ? resolveInvocationPath(input) : input;
}

/**
 * The registry path (`config get defaultWorkspace`) of the command whose action
 * is about to run, set by the preAction hook so `runCliAction` decides whether
 * to record from the same classification table as the guard. Declared above
 * `buildProgram` because the main-module parse runs during module evaluation,
 * before any later `let` is initialized.
 */
let invokedCommandKey: string | null = null;

export function buildProgram(): Command {
  const program = new Command();
  addJsonOption(program.command("provider-usage")
    .description("Shared credential-aware usage diagnostics for Codex, Claude Code and OpenCode")
    .option("--refresh", "Make one bounded usage read per supported provider; no shared cache writes")
    .option("--claude-source <source>", "auto, environment, file or keychain; explicit selection never falls back", "auto")
    .option("--opencode-session <id>", "Read one explicitly named existing OpenCode session; requires Python 3 and a Unix PTY")
    .option("--opencode-export <file>", "Read one explicitly named OpenCode JSON export; relative paths use the invocation directory", resolveAskFileOption))
    .action((options: { refresh?: boolean; claudeSource?: string; opencodeSession?: string; opencodeExport?: string; json?: boolean }) =>
      runCliAction("provider-usage", options, () => runProviderUsageCommand(options),
        (response) => [JSON.stringify(response.data, null, 2)]));

  const spend = program.command("spend").description("Read-only checks that a launch cannot spend money");
  addJsonOption(spend.command("check")
    .description("Say clear (exit 0), risk (3) or unknown (4) for paid-usage mechanisms; prints names and codes only, never a secret")
    .option("--provider <provider>", "claude, codex, opencode or all", "all")
    .option("--launch-env <mode>", "current, or stripped to remove every billing variable before probing", "current")
    .option("--model <id>", "OpenCode model id to route-check"))
    .action((options: { provider?: string; launchEnv?: string; model?: string; json?: boolean }) =>
      runCliAction("spend.check", options, () => {
        const response = runSpendCheckCommand(options);
        process.exitCode = spendExitCode(response.data.verdict);
        return response;
      }, (response) => [
        `Spend check: ${response.data.verdict}`,
        ...response.data.providers.map((provider) => `  ${provider.id}: ${provider.verdict}${provider.codes.length > 0 ? ` (${provider.codes.join(", ")})` : ""}`),
        ...(response.data.warnings.length > 0 ? [`Warnings: ${response.data.warnings.join(", ")}`] : [])
      ]));

  registerLoopCommands(program);
  registerAssetCommands(program);
  registerBackupCommands(program);
  registerBugCommand(program);
  registerLocalCommands(program);


  program
    .name("arcadia")
    .description("Local-first project operating system CLI")
    .version("0.1.0")
    .exitOverride((error) => {
      if (error.exitCode !== 0) {
        throw error;
      }
    })
    .configureOutput({
      writeErr() {}
    });

  addJsonOption(
    program.command("audit").description("Run bounded host-owned local audits without widening agent sandbox access")
      .command("host-preview")
      .description("Serve a built static site read-only on loopback for a browser/Lighthouse audit; run from a host terminal")
      .requiredOption("--root <directory>", "Built static site directory")
      .option("--seconds <seconds>", "Bounded preview lifetime (60–1800)", "900")
  ).action((options: { root: string; seconds: string; json?: boolean }) =>
    runCliAction("audit.host-preview", options, () => runHostAuditPreviewCommand({ root: options.root, seconds: Number(options.seconds) }), renderHostAuditPreviewSuccess)
  );

  addJsonOption(
    program
    .command("init")
    .description("Initialize an Arcadia workspace")
      .argument("<workspace>", "Workspace path")
      .option("--profile <name>", "Optional workspace profile: arcadia, or experiment (a fresh, disposable workspace; Decision 0082)")
  ).action((workspace: string, options: { profile?: string; json?: boolean }) =>
    runCliAction("init", options, () => runInitCommand(workspace, options), renderInitSuccess)
  );

  const config = program.command("config").description("User-level Arcadia configuration");
  const configSet = config.command("set").description("Set user-level Arcadia configuration");
  addJsonOption(
    configSet
      .command("defaultWorkspace")
      .description("Set the persistent default workspace")
      .argument("<workspace>", "Workspace path")
  ).action((workspace: string, options: { json?: boolean }) =>
    runCliAction(
      "config.set.defaultWorkspace",
      options,
      () => {
        const updated = setDefaultWorkspace(workspace);
        return createSuccess({
          command: "config.set.defaultWorkspace",
          data: {
            defaultWorkspace: updated.defaultWorkspace ?? null,
            configPath: userConfigPath()
          }
        });
      },
      renderConfigDefaultWorkspaceSuccess
    )
  );

  const configGet = config.command("get").description("Inspect user-level Arcadia configuration");
  addJsonOption(
    configGet
      .command("defaultWorkspace")
      .description("Show the persistent default workspace")
  ).action((options: { json?: boolean }) =>
    runCliAction(
      "config.get.defaultWorkspace",
      options,
      () => {
        const loaded = loadUserConfig();
        return createSuccess({
          command: "config.get.defaultWorkspace",
          data: {
            defaultWorkspace: loaded.defaultWorkspace ?? null,
            configPath: userConfigPath()
          }
        });
      },
      renderConfigDefaultWorkspaceSuccess
    )
  );
  const workspace = program.command("workspace").description("Workspace utilities");
  addJsonOption(
    workspace
      .command("resolve")
      .description("Show the workspace resolution result")
      .option("--workspace <path>", "Workspace path")
  ).action((options: { workspace?: string; json?: boolean }) =>
    runCliAction(
      "workspace.resolve",
      options,
      () => {
        const resolution = reportWorkspaceResolution({ workspace: options.workspace });
        return createSuccess({
          command: "workspace.resolve",
          workspace: resolution.workspacePath ?? undefined,
          data: {
            source: resolution.source,
            workspacePath: resolution.workspacePath,
            detail: resolution.detail,
            warning: resolution.warning,
            experiment: resolution.workspacePath ? readExperimentWorkspace(resolution.workspacePath) !== null : false,
            inlineWorkspaceRequired: resolution.inlineWorkspaceRequired,
            ...(resolution.refused ? { refused: resolution.refused } : {})
          }
        });
      },
      renderWorkspaceResolveSuccess
    )
  );
  addJsonOption(
    workspace
      .command("leak-check")
      .description("Snapshot what an experiment workspace must never change (live Project count and queue revision, host config hashes, Arcadia launch agents), plus attributed live activity rows and repository refs; read-only and unrecorded")
      .option("--record <file>", "Write the snapshot to this file")
      .option("--baseline <file>", "Compare with an earlier snapshot; any change fails the command")
      .option("--live <path>", "Live workspace to read (default: the user config defaultWorkspace, never ARCADIA_WORKSPACE)")
      .option("--live-repo <path>", "Live repository whose refs to list (default: the live workspace's registered Arcadia Project repository)")
  ).action((options: { record?: string; baseline?: string; live?: string; liveRepo?: string; json?: boolean }) =>
    runCliAction("workspace.leak-check", options, () => runLeakCheckCommand(options), renderLeakCheckSuccess)
  );
  addJsonOption(
    workspace
      .command("guard")
      .description("Check whether a guarded operation may run against the resolved workspace; refuses inside an experiment workspace (for shell callers)")
      .argument("<operation>", "Guarded operation, e.g. services.restart")
      .option("--workspace <path>", "Workspace path")
  ).action((operation: string, options: { workspace?: string; json?: boolean }) =>
    runCliAction(
      "workspace.guard",
      options,
      () => runWorkspaceGuardCommand({ operation, workspace: options.workspace }),
      renderWorkspaceGuardSuccess
    )
  );

  const dogfood = program.command("dogfood").description("Compatibility shortcuts for .arcadia-workspace");
  addJsonOption(
    dogfood
      .command("init")
      .description("Initialize .arcadia-workspace with the Arcadia workspace profile")
  ).action((options: { json?: boolean }) =>
    runCliAction("dogfood.init", options, () => runDogfoodInitCommand(), renderDogfoodInitSuccess)
  );
  addJsonOption(
    dogfood
      .command("ask")
      .description("Issue a request through arcadia ask using .arcadia-workspace")
      .argument("<request>", "Natural-language request")
      .option("--run-safe", "Immediately run deterministic safe steps")
  ).action((request: string, options: { runSafe?: boolean; json?: boolean }) =>
    runCliAction(
      "dogfood.ask",
      options,
      () => runDogfoodAskCommand({ request, runSafe: options.runSafe }),
      renderDogfoodAskSuccess
    )
  );
  addJsonOption(
    dogfood
      .command("status")
      .description("Print status for .arcadia-workspace")
  ).action((options: { json?: boolean }) =>
    runCliAction("dogfood.status", options, () => runDogfoodStatusCommand(), renderStatusSuccess)
  );
  const dogfoodReview = dogfood
    .command("review")
    .description("Review Requires Review items in .arcadia-workspace");
  addJsonOption(dogfoodReview).action((options: { json?: boolean }) =>
    runCliAction(
      "dogfood.review",
      jsonOptionsFromArgv(options),
      () => runDogfoodReviewCommand(),
      renderReviewRequiredSuccess
    )
  );
  addJsonOption(
    dogfoodReview
      .command("show")
      .description("Show detailed Requires Review context from .arcadia-workspace")
      .argument("<id>", "Requires Review item id")
  ).action((id: string, options: { json?: boolean }) =>
    runCliAction(
      "dogfood.review.show",
      jsonOptionsFromArgv(options),
      () => runDogfoodReviewShowCommand(id),
      renderReviewShowSuccess
    )
  );
  addJsonOption(
    dogfoodReview
      .command("approve")
      .description("Approve a Requires Review item from .arcadia-workspace")
      .argument("<id>", "Requires Review item id")
      .option("--execute", "Execute the approved review item with an agent executor")
      .option("--no-execute", "Approve without executor execution and leave an execution review item")
      .option("--executor <name>", "Executor adapter to use when execution runs", "codex")
  ).action((id: string, options: { execute?: boolean; executor?: string; json?: boolean }) =>
    runCliAction(
      "dogfood.review.approve",
      jsonOptionsFromArgv(options),
      () => runDogfoodReviewApproveCommand(id, { execute: options.execute, executor: options.executor }),
      renderReviewDecisionSuccess
    )
  );
  addJsonOption(
    dogfoodReview
      .command("reject")
      .description("Reject a Requires Review item from .arcadia-workspace")
      .argument("<id>", "Requires Review item id")
  ).action((id: string, options: { json?: boolean }) =>
    runCliAction(
      "dogfood.review.reject",
      jsonOptionsFromArgv(options),
      () => runDogfoodReviewRejectCommand(id),
      renderReviewDecisionSuccess
    )
  );
  addJsonOption(
    dogfoodReview
      .command("defer")
      .description("Keep a Requires Review item open in .arcadia-workspace")
      .argument("<id>", "Requires Review item id")
  ).action((id: string, options: { json?: boolean }) =>
    runCliAction(
      "dogfood.review.defer",
      jsonOptionsFromArgv(options),
      () => runDogfoodReviewDeferCommand(id),
      renderReviewDecisionSuccess
    )
  );

  addJsonOption(
    program
    .command("status")
      .description("Print workspace status and write reports/status.md")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("status", options, () => runStatusCommand(options), renderStatusSuccess)
  );

  const ask = addJsonOption(
    program
      .command("ask")
      .description("Resolve natural language intent into an auditable Action and workflow plan")
      .argument("<request>", "Natural-language request")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--project <project-id>", "Optional project id")
      .option("--milestone <milestone-id>", "Optional milestone id")
      .option("--agent-profile <name>", "Coding agent profile for planning or build packets")
      .option("--source-ingress <source>", "Ingress source for audit trails")
      .option("--request-id <id>", "Idempotency key for this submitted capture")
      .option("--direction-target <json>", "Opt-in direction capture only: immutable explicit Project/Plan/Action target; no intent routing or execution")
      .option("--back-burner", "Shelve this request through the existing Back Burner intake path")
      .option("--source-ref <reference>", "Path, document id, or URL containing the full idea")
      .option("--surface-date <YYYY-MM-DD>", "Resurface on or after this date")
      .option("--surface-dependency <action-id>", "Resurface when this Action reaches --dependency-status")
      .option("--dependency-status <status>", "Dependency status: open, in_progress, done, blocked", "done")
      .option("--surface-predicate <name>", "Resurface when a registered predicate returns true")
      .option("--tag <tags...>", "Facet tags for grouping")
      .option("--reply-review-id <review-id>", "Review id from adapter reply context")
      .option("--run-safe", "Immediately run deterministic safe steps")
      .option("--verbose", "Also print the stewardship, interpretation and Ask rule detail (--json always includes it)")
  ).action((request: string, options: {
    workspace: string;
    project?: string;
    milestone?: string;
    agentProfile?: string;
    sourceIngress?: string;
    requestId?: string;
    directionTarget?: string;
    backBurner?: boolean;
    sourceRef?: string;
    surfaceDate?: string;
    surfaceDependency?: string;
    dependencyStatus?: string;
    surfacePredicate?: string;
    tag?: string[];
    replyReviewId?: string;
    runSafe?: boolean;
    verbose?: boolean;
    json?: boolean;
  }) => {
    if (options.directionTarget !== undefined) return runCliAction("ask", options, () => {
      if (options.runSafe || options.backBurner || options.project || options.milestone || options.replyReviewId || options.agentProfile || options.sourceIngress ||
        options.sourceRef || options.surfaceDate || options.surfaceDependency || options.surfacePredicate || options.tag?.length || options.dependencyStatus !== "done") {
        throw validationError("Direction capture cannot be combined with execution or ordinary routing options; its target is explicit and immutable.");
      }
      return runDirectionCaptureCommand({ workspace: options.workspace, request, requestId: options.requestId, directionTarget: options.directionTarget! });
    }, response => [`Direction ${response.data.direction.state}: ${response.data.direction.requestId}`]);
    return runCliAction(
    "ask",
    options,
    () => runAskCommand({
      ...options,
      request,
      captureAsIdea: options.backBurner,
      surfaceCondition: surfaceConditionFromOptions(options),
      facetTags: options.tag as BackBurnerFacetTag[] | undefined,
      adapterMetadata: options.replyReviewId ? { reviewId: options.replyReviewId } : undefined
    }),
    (response) => renderAskSuccess(response, { verbose: options.verbose })
  ); });

  addJsonOption(
    ask
      .command("show")
      .description("Show the exact capture, classification, Project, and resulting records for an Ask; with --coverage, report how much operator input passed through Ask or Ingress (read-only)")
      .argument("[id]", "capture_… id from the receipt, its request id, or an ask_… id (omit with --coverage)")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--coverage", "Report captured operator inputs over canonical operator writes per surface instead of tracing one Ask")
      .option("--since <time>", "With --coverage: window start, an ISO time or a look-back (30m, 6h, 7d, 2w); default 7d")
      .option("--ingress-root <path>", "With --coverage: Ingress root holding <source>/Done and Failed sidecars; default the iCloud ArcadiaIngress folder")
  ).action((id: string | undefined, _options: unknown, command: Command) => {
    const options: { workspace: string; json?: boolean; coverage?: boolean; since?: string; ingressRoot?: string } = command.optsWithGlobals();
    if (options.coverage) {
      return runCliAction(
        "ask.coverage",
        options,
        () => {
          if (id) throw validationError("--coverage reports across all Asks; do not pass an id.", { id });
          return runAskCoverageCommand({ workspace: options.workspace, since: options.since, ingressRoot: options.ingressRoot });
        },
        renderAskCoverageSuccess
      );
    }
    return runCliAction("ask.show", options, () => {
      if (options.since || options.ingressRoot) throw validationError("--since and --ingress-root apply only with --coverage.", {});
      if (!id) throw validationError("An id is required: arcadia ask show <capture_…|request id|ask_…>, or arcadia ask show --coverage.", {});
      return runAskShowCommand({ ...options, id });
    }, renderAskTrailSuccess);
  });

  addJsonOption(
    ask
      .command("correct")
      .description("Re-route an Ask Arcadia heard wrongly, through the existing writers only; the record it replaces is closed, linked as superseded and never deleted")
      .argument("<ask_id>", "ask_… id from the 'Heard:' receipt line (or its capture id)")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--type <type>", "What the Ask should have been: work, idea, answer or status")
      .option("--project <project>", "Move the Ask to this Project (id, slug or name)")
      .option("--ref <decision>", "With --type answer: the pending Decision (id or slug) the Ask answers; never inferred")
      .option("--source <source>", "Where the correction came from: cli (default) or discord", "cli")
      .option("--actor <id>", "The authenticated sender, when the source knows it (a Discord author id)")
  ).action((askId: string, _options: unknown, command: Command) => {
    const options: { workspace: string; type?: string; project?: string; ref?: string; source?: string; actor?: string; json?: boolean } = command.optsWithGlobals();
    return runCliAction("ask.correct", options, () => {
      if (options.source !== undefined && options.source !== "cli" && options.source !== "discord") {
        throw validationError("--source must be cli or discord.", { source: options.source });
      }
      return runAskCorrectCommand({
        workspace: options.workspace,
        askId,
        type: options.type,
        project: options.project,
        ref: options.ref,
        source: options.source,
        actor: options.actor
      });
    }, renderAskCorrectSuccess);
  });

  addJsonOption(
    ask
      .command("report")
      .description("Report how well Ask routing is doing per operator source: vanish rate, corrections, questions, Back Burner arrivals, memo hits, recurrence and planning flags (read-only)")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--since <time>", "Window start, an ISO time or a look-back (30m, 6h, 7d, 2w); default 7d")
  ).action((_options: unknown, command: Command) => {
    const options: { workspace: string; since?: string; json?: boolean } = command.optsWithGlobals();
    return runCliAction(
      "ask.report",
      options,
      () => runAskReportCommand({ workspace: options.workspace, since: options.since }),
      renderAskReportSuccess
    );
  });

  addJsonOption(
    program
      .command("ask-trail")
      .description("Show what an Ask became: its capture, classification, Project, and every resulting Action, Decision, or Back Burner item")
      .argument("<id>", "capture_… id from the Ask receipt, its request id, or an ask_… id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((id: string, options: { workspace: string; json?: boolean }) =>
    runCliAction("ask-trail", options, () => runAskTrailCommand({ ...options, id }), renderAskTrailSuccess)
  );

  const askRule = program.command("ask-rule").description("Inspect deterministic Ask routing rules");

  const agentAsk = program.command("agent-ask").description("Preview coding-agent Project management intent");
  addJsonOption(agentAsk.command("preview")
    .description("Normalize Agent Ask v1 and preview canonical effects without Project writes")
    .argument("[request]", "Strict Agent Ask v1 YAML or natural fallback text")
    .option("--file <path>", "Read the Agent Ask from this file inside the caller's repository; a relative path resolves from where you ran the command", resolveAskFileOption)
    .option("--request-id <id>", "Required idempotency key for natural fallback; also resolves a drift-recovered Ask by id when no request or --file is given")
    .option("--project <project>", "Destination Project for natural fallback")
    .option("--dir <path>", "Repository root: resolves a drift-recovered Ask's isolated branch, and where other unprocessed .arcadia/asks/ files are auto-discovered from", resolveInvocationPath, invocationRoot())
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((request: string | undefined, options: { workspace: string; file?: string; requestId?: string; project?: string; dir: string; json?: boolean }) =>
    runCliAction("agent-ask.preview", options, () => runAgentAskPreviewCommand({ ...options, request }), renderAgentAskPreviewSuccess)
  );
  addJsonOption(agentAsk.command("draft")
    .description("Validate an Agent Ask and place it at .arcadia/asks/agent-ask-<request_id>.yaml, previewing it too if a workspace is ready")
    .argument("[request]", "Strict Agent Ask v1 YAML/JSON or natural fallback text")
    .option("--file <path>", "Read the Agent Ask from this file inside the caller's repository; a relative path resolves from where you ran the command", resolveAskFileOption)
    .option("--request-id <id>", "Required idempotency key for natural fallback")
    .option("--project <project>", "Destination Project for natural fallback")
    .option("--dir <path>", "Repository root containing .arcadia/asks/; also where other unprocessed files there are auto-discovered from", resolveInvocationPath, invocationRoot())
    .option("--workspace <path>", "Workspace path for the optional preview step", defaultWorkspace())
  ).action((request: string | undefined, options: { dir: string; workspace: string; file?: string; requestId?: string; project?: string; json?: boolean }) =>
    runCliAction("agent-ask.draft", options, () => runAgentAskDraftCommand({ ...options, request }), renderAgentAskDraftSuccess)
  );
  addJsonOption(agentAsk.command("settle")
    .description("Preview or apply the terminal disposition and effects of one Agent Ask proposal")
    .requiredOption("--proposal <id>", "Proposal id or original Agent Ask request id")
    .requiredOption("--request-id <id>", "Idempotency key for this settlement")
    .requiredOption("--disposition <accepted|rejected>", "Terminal proposal disposition")
    .option("--responsibility <responsibility>", "Responsibility for each created or amended Action: autonomous, agent, requires_review, blocked")
    .option("--activate", "Activate the named draft Plan, preserving unfinished work in the previous Plan")
    .option("--action <id>", "Explicit eligible first Action for Plan activation")
    .option("--model <id>", "Explicit coding-agent model pin for Plan activation")
    .option("--effort <level>", "Reasoning effort for Plan activation")
    .option("--top", "Place the accepted Action bundle or active Plan at the top of the queue")
    .option("--before <project/action>", "Place the accepted Action bundle or active Plan before this ordered Action")
    .option("--after <project/action>", "Place the accepted Action bundle or active Plan after this ordered Action")
    .option("--revision <number>", "Expected queue revision")
    .option("--preview <sha256>", "Exact preview fingerprint required with --apply")
    .option("--apply", "Apply the exact previewed settlement")
    .option("--operator", "Compatibility flag; deterministic complete-intent settlements are agent-executable")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
    .addHelpText("after", `
Two-phase usage: preview first, then apply with the fingerprint it prints.
  arcadia agent-ask settle --proposal <id> --request-id <settle-id> --disposition accepted
  arcadia agent-ask settle --proposal <id> --request-id <settle-id> --disposition accepted --apply --preview <fingerprint>
Add placement flags (--top | --before | --after) and --revision to BOTH calls when the Ask creates Actions;
the fingerprint hashes them, so any change between preview and apply is refused.`)
  ).action((options: {
    workspace: string; proposal: string; requestId: string; disposition: string; responsibility?: string;
    activate?: boolean; action?: string; model?: string; effort?: string;
    top?: boolean; before?: string; after?: string; revision?: string; preview?: string; apply?: boolean; operator?: boolean; json?: boolean;
  }) => runCliAction("agent-ask.settle", options, () => runAgentAskSettleCommand({
    ...options,
    disposition: options.disposition as "accepted" | "rejected",
    responsibility: options.responsibility as "autonomous" | "agent" | undefined,
    revision: options.revision === undefined ? undefined : Number(options.revision)
  }), renderAgentAskSettleSuccess));
  addJsonOption(agentAsk.command("contract")
    .description("Print the Agent Ask v1 schema, intents, and authority boundary")
  ).action((options: { json?: boolean }) =>
    runCliAction("agent-ask.contract", options, () => runAgentAskContractCommand(), renderAgentAskContractSuccess)
  );
  addJsonOption(agentAsk.command("pending")
    .description("List Agent Ask proposals awaiting the operator's terminal disposition")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("agent-ask.pending", options, () => runAgentAskPendingCommand({ workspace: options.workspace }), renderAgentAskPendingSuccess)
  );
  addJsonOption(agentAsk.command("vision")
    .description("Recover the operator's vision and its 14 intentions (F01–F14) from the recorded Asks and lesson, read-only; fails visibly on missing evidence")
    .option("--project <slug>", "Project whose records are read", ARCADIA_VISION_SOURCES.project)
    .option("--flow-request <id>", "Flow Ask request id", ARCADIA_VISION_SOURCES.flow.requestId)
    .option("--flow-proposal <id>", "Flow Ask proposal id", ARCADIA_VISION_SOURCES.flow.proposalId)
    .option("--board-request <id>", "Vision board Ask request id", ARCADIA_VISION_SOURCES.board.requestId)
    .option("--board-proposal <id>", "Vision board Ask proposal id", ARCADIA_VISION_SOURCES.board.proposalId)
    .option("--lesson <id>", "Vision lesson id", ARCADIA_VISION_SOURCES.lessonId)
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: AgentAskVisionOptions & { json?: boolean }) =>
    runCliAction("agent-ask.vision", options, () => runAgentAskVisionCommand(options), renderAgentAskVisionSuccess)
  );
  addJsonOption(agentAsk.command("notifications")
    .description("List durable Agent Ask settlement pings pending Discord delivery")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("agent-ask.notifications", options, () => runAgentAskNotificationsCommand(options), renderAgentAskNotificationsSuccess)
  );
  addJsonOption(agentAsk.command("notification-sent")
    .description("Record successful Discord delivery for one Agent Ask settlement")
    .requiredOption("--settlement <id>", "Settlement id")
    .requiredOption("--message-id <id>", "Discord message id")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; settlement: string; messageId: string; json?: boolean }) =>
    runCliAction("agent-ask.notification-sent", options, () => runAgentAskNotificationSentCommand(options), renderAgentAskNotificationSentSuccess)
  );

  const operatorAction = program.command("operator-action").description("Generate validated /actions operator buttons; generating one grants nothing");
  addJsonOption(operatorAction.command("settle-ask")
    .description("Write a pinned one-shot button that settles exactly one recorded Agent Ask into this checkout's Project library")
    .requiredOption("--project <slug>", "Registered Project that owns the Ask and this library")
    .requiredOption("--proposal <id>", "Agent Ask request id (or agentask_ proposal id)")
    .requiredOption("--fingerprint <sha256>", "The proposal's full preview fingerprint, as agent-ask preview printed it")
    .requiredOption("--disposition <accepted|rejected>", "Disposition the button applies")
    .option("--top", "Place an accepted Action bundle at the top of the queue")
    .option("--id <id>", "Action id (default settle-<request id> or reject-<request id>)")
    .option("--dir <path>", "A checkout of the Project's repository; the pair is written to its operator library", resolveInvocationPath, invocationRoot())
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { project: string; proposal: string; fingerprint: string; disposition: string; top?: boolean; id?: string; dir: string; workspace: string; json?: boolean }) =>
    runCliAction("operator-action.settle-ask", options, () => runOperatorActionSettleAskCommand(options), renderOperatorActionSettleAskSuccess));

  const startRun = program.command("start-run").description("Prepare per-run START cards (Decisions 0156, 0157); preparing one grants nothing");
  addJsonOption(startRun.command("pins")
    .description("Print the pins JSON of one per-run START card from live read-only state; writes nothing, emits no script or manifest")
    .requiredOption("--plan <slug>", "Plan the run executes")
    .requiredOption("--actions <list>", "Comma-separated Action slugs, in queue order")
    .requiredOption("--provider <id>", "Coding-agent provider (claude-code-cli)")
    .requiredOption("--expires-hours <n>", "Hours until the card expires (at most 24)")
    .option("--repository <path>", "Arcadia repository (default: git toplevel of the current directory)")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
    .option("--delegated-from <card/run>", "Decision 0163: pin Rowan's successor card, delegated from the operator's originating press (card id / executor run id)")
    .option("--day-grant-from <card/run>", "Decision 0173: pin Rowan's START card within the operator's day approval (day-grant card id / executor run id)")
    .option("--previous-cause <slug>", "Decision 0173: the stable name of the latest START press's cause; recorded, not machine-proved")
    .option("--previous-evidence <pointer>", "Decision 0173: https URL or repository path of that cause's evidence")
    .option("--fix-pull-request <url>", "Decision 0173: the merged pull request that fixed the cause")
    .option("--fix-commit <sha>", "Decision 0173: that fix's commit, which must be on origin main")
    .option("--reproduction <path>", "Decision 0173: the repository fixture or replay that reproduces the cause")
    .option("--fix-cause <slug>", "Decision 0187: the cause that fix addresses; after a failed batch it must equal --previous-cause")
    .option("--observed-cleared <pointer>", "Decision 0173: for an outside cause with no code fix, where it was observed cleared")
  ).action((options: { plan: string; actions: string; provider: string; expiresHours: string; repository?: string; workspace?: string; delegatedFrom?: string; dayGrantFrom?: string; previousCause?: string; previousEvidence?: string; fixPullRequest?: string; fixCommit?: string; reproduction?: string; fixCause?: string; observedCleared?: string; json?: boolean }) =>
    runCliAction("start-run.pins", options, () => {
      const response = runStartRunPinsCommand(options);
      if (!options.json) for (const warning of response.warnings) process.stderr.write(`Warning: ${warning}\n`);
      return response;
    }, renderStartRunPinsSuccess));
  addJsonOption(startRun.command("day-pins")
    .description("Decision 0173: print the pins of one day-grant card for the operator to press; writes nothing and grants nothing")
    .requiredOption("--plan <slug>", "The active Plan the day would cover")
    .requiredOption("--expires-hours <n>", "Hours until the card expires unpressed (at most 24)")
    .option("--repository <path>", "Arcadia repository (default: git toplevel of the current directory)")
  ).action((options: { plan: string; expiresHours: string; repository?: string; json?: boolean }) =>
    runCliAction("start-run.day-pins", options, () => runStartRunDayPinsCommand(options), (response) => JSON.stringify(response.data, null, 2).split("\n")));
  addJsonOption(startRun.command("standing-pins")
    .description("Decision 0241: print the pins of one standing-grant card for the operator to press; writes nothing and grants nothing")
    .requiredOption("--plan <slug>", "The active Plan the grant would cover")
    .requiredOption("--expires-hours <n>", "Hours until the card expires unpressed (at most 24)")
    .option("--repository <path>", "Arcadia repository (default: git toplevel of the current directory)")
  ).action((options: { plan: string; expiresHours: string; repository?: string; json?: boolean }) =>
    runCliAction("start-run.standing-pins", options, () => runStartRunStandingPinsCommand(options), (response) => JSON.stringify(response.data, null, 2).split("\n")));
  addJsonOption(startRun.command("grant-status")
    .description("Decision 0241: whether the standing START grant is open, its Plan, approval run and what ended it; read-only")
    .option("--repository <path>", "Arcadia repository (default: git toplevel of the current directory)")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
    .option("--library <path>", "Operator-script library (default: the main checkout's library)")
  ).action((options: { repository?: string; workspace?: string; library?: string; json?: boolean }) =>
    runCliAction("start-run.grant-status", options, () => runStartRunGrantStatusCommand(options), (response) => JSON.stringify(response.data, null, 2).split("\n")));
  addJsonOption(startRun.command("derive")
    .description("Decision 0241: derive the whole standing-grant START card from main, the queue, production and the open grant; read-only, accepts no value for any card field")
    .option("--repository <path>", "Arcadia repository (default: git toplevel of the current directory)")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
    .option("--library <path>", "Operator-script library (default: the main checkout's library)")
    .option("--verify-card <descriptor>", "Compare this card on disk with the derivation, byte for byte, and name each differing field (the press-time CARD_NOT_DERIVED check)")
    .option("--current-press <press>", "With --verify-card, run mode only: this card's own in-flight press as <card>/<pressId>, which is not a previous press (scripts/start-run.sh passes it)")
    .allowUnknownOption()
    .allowExcessArguments()
  ).action((options: { repository?: string; workspace?: string; library?: string; verifyCard?: string; currentPress?: string; json?: boolean }, command: Command) =>
    runCliAction("start-run.derive", options, () => runStartRunDeriveCommand({ ...options, unknownArguments: command.args }), (response) => JSON.stringify(response.data, null, 2).split("\n")));
  addJsonOption(startRun.command("day-evidence")
    .description("Decision 0173: print production's policy transitions and admitted Sessions since Decision 0170; read-only")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace?: string; json?: boolean }) =>
    runCliAction("start-run.day-evidence", options, () => runStartRunDayEvidenceCommand(options), (response) => JSON.stringify(response.data, null, 2).split("\n")));
  addJsonOption(startRun.command("hold")
    .description("Hold a waiting START card: the run window reports it as held and does not count it as opening the window; writes only <card>.held.json")
    .argument("<card>", "The START card id")
    .requiredOption("--reason <text>", "Why the card is held (at most 500 characters)")
    .requiredOption("--evidence <url-or-path>", "An https URL or a repository-relative path that shows why")
    .option("--by <name>", "Who holds it (default: the local user)")
    .option("--repository <path>", "Arcadia repository (default: the current directory)")
    .option("--library <path>", "Operator-script library (default: the main checkout's library)")
  ).action((card: string, options: { reason: string; evidence: string; by?: string; repository?: string; library?: string; json?: boolean }) =>
    runCliAction("start-run.hold", Object.assign(options, { card }), () => runStartRunHoldCommand(Object.assign(options, { card })), (response) => JSON.stringify(response.data, null, 2).split("\n")));
  addJsonOption(startRun.command("unhold")
    .description("Clear a START card hold: removes only <card>.held.json and records the removal in <card>.held-history.jsonl")
    .argument("<card>", "The START card id")
    .requiredOption("--reason <text>", "Why the hold is cleared (at most 500 characters)")
    .option("--by <name>", "Who clears it (default: the local user)")
    .option("--repository <path>", "Arcadia repository (default: the current directory)")
    .option("--library <path>", "Operator-script library (default: the main checkout's library)")
  ).action((card: string, options: { reason: string; by?: string; repository?: string; library?: string; json?: boolean }) =>
    runCliAction("start-run.unhold", Object.assign(options, { card }), () => runStartRunUnholdCommand(Object.assign(options, { card })), (response) => JSON.stringify(response.data, null, 2).split("\n")));
  addJsonOption(startRun.command("gate-check")
    .description("Issue #2038: list the pending Agent Asks and open Decisions that name a pinned Action and would idle the run; read-only")
    .requiredOption("--project <slug>", "Project whose Actions are pinned")
    .requiredOption("--action <id...>", "A pinned Action id (repeatable)")
    .option("--repository <path>", "Repository holding the Project's Decisions (default: the current directory)")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { project: string; action: string[]; repository?: string; workspace?: string; json?: boolean }) =>
    runCliAction("start-run.gate-check", options, () => runStartRunGateCheckCommand({ ...options, actions: options.action }), (response) => JSON.stringify(response.data, null, 2).split("\n")));
  addJsonOption(startRun.command("readiness")
    .description("Read-only: every ready Action across the Project's accepted (active) Plans, a reason for each other Action, and the shortfall against a batch of two; with --plan and --action, whether that scope would be admitted now. Proposes and grants nothing")
    .requiredOption("--project <slug>", "Project whose accepted Plans are listed")
    .option("--repository <path>", "Repository holding the Project's documents (default: the current directory)")
    .option("--plan <slug>", "Admission check: the Plan the scope is drawn from")
    .option("--action <id...>", "Admission check: an Action of that Plan (repeatable)")
  ).action((options: { project: string; repository?: string; plan?: string; action?: string[]; json?: boolean }) =>
    runCliAction("start-run.readiness", options, () => runStartRunReadinessCommand({ project: options.project, repository: options.repository, plan: options.plan, actions: options.action }), renderStartRunReadinessSuccess));
  addJsonOption(startRun.command("sign-in")
    .description("Run only by a per-run START card: the Decision 0161 / 0143 sign-in renewal and bound-worker usage check, once (or --check-only)")
    .requiredOption("--repository <path>", "The Arcadia main checkout the bound worker serves")
    .requiredOption("--workspace <path>", "The configured live workspace")
    .requiredOption("--project <slug>", "Project whose repository holds the diagnostic Decision")
    .requiredOption("--card <id>", "The START card id")
    .requiredOption("--run-id <id>", "The card's run id")
    .requiredOption("--run-directory <path>", "The card's run directory")
    .requiredOption("--release <sha>", "The reviewed revision the bound worker must run")
    .requiredOption("--policy-revision <n>", "Production policy revision (Off)")
    .requiredOption("--policy-epoch <n>", "Production policy epoch")
    .option("--check-only", "Only the read-only checks that precede the daily claim; claims and changes nothing")
  ).action((options: { repository: string; workspace: string; project: string; card: string; runId: string; runDirectory: string; release: string; policyRevision: string; policyEpoch: string; checkOnly?: boolean; json?: boolean }) =>
    runCliAction("start-run.sign-in", options, () => runStartRunSignInCommand(options), renderStartRunSignInSuccess));

  const operatorInteraction = program.command("operator-interaction")
    .description("Record when an agent acted on the operator's words, so the digest can count operator touches; local and append-only");
  addJsonOption(operatorInteraction.command("record")
    .description("Append one interaction: the operator's exact words, what they unlocked, and whether only the operator could have done it. Records; authorizes nothing")
    .requiredOption("--words <text>", "The operator's exact words, e.g. \"Yes merge them\"")
    .requiredOption("--unlocked <text>", "What the interaction unlocked, e.g. \"merge of PR #2184\"")
    .option("--required", "Only the operator's authority could do this")
    .option("--avoidable", "The system could have proceeded without asking")
    .option("--ref <ref>", "The PR, card or Decision it acted on")
    .option("--project <slug>", "Project slug")
    .option("--at <instant>", "When the operator said it (default now)")
    .option("--waiting-since <instant>", "When the work started waiting for this answer")
    .option("--agent <name>", "Who is recording it")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; words: string; unlocked: string; required?: boolean; avoidable?: boolean; ref?: string; project?: string; at?: string; waitingSince?: string; agent?: string; json?: boolean }) =>
    runCliAction("operator-interaction.record", options, () => runOperatorInteractionRecordCommand(options), renderOperatorInteractionRecordSuccess)
  );
  addJsonOption(operatorInteraction.command("list")
    .description("List recorded operator interactions (default: the last 7 days)")
    .option("--since <instant>", "Inclusive start")
    .option("--until <instant>", "Exclusive end")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; since?: string; until?: string; json?: boolean }) =>
    runCliAction("operator-interaction.list", options, () => runOperatorInteractionListCommand(options), renderOperatorInteractionListSuccess)
  );

  const ping = program.command("ping").description("Send the operator a short read-only Discord nudge (look at this, FYI)");
  addJsonOption(ping.command("send", { isDefault: true })
    .description("Queue one read-only ping. It approves nothing and answers nothing; use an Agent Ask for anything durable. A message starting with - or with the word pending/sent needs `--` before it")
    .argument("<message...>", "What the operator should know or look at (500 characters at most)")
    .option("--channel <alias>", "Configured Discord channel alias (DISCORD_PING_CHANNELS); default channel when omitted")
    .option("--kind <kind>", "look | fyi | attention", "fyi")
    .option("--link <url>", "An http(s) URL to open, such as a dashboard page or a PR")
    .option("--todo <key>", "The /todo item this is about, as <kind>:<project>/<id> (the key `arcadia todo` prints); the Discord message links straight to it")
    .option("--agent <name>", "Who is pinging, shown in the message")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((message: string[], options: { workspace: string; kind?: string; channel?: string; link?: string; todo?: string; agent?: string; json?: boolean }, command: Command) =>
    runCliAction("ping.send", options, () => {
      refuseLikelyMissingPingSubcommand(message, (command.parent?.parent as { rawArgs?: string[] } | null | undefined)?.rawArgs ?? [], options); // rawArgs is set by parse() but not typed
      return runPingSendCommand({ ...options, message: message.join(" "), env: process.env });
    }, renderPingSendSuccess)
  );
  addJsonOption(ping.command("pending")
    .description("List operator pings pending Discord delivery")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("ping.pending", options, () => runPingPendingCommand(options), renderPingPendingSuccess)
  );
  addJsonOption(ping.command("sent")
    .description("Record successful Discord delivery for one operator ping")
    .requiredOption("--id <id>", "Ping id")
    .requiredOption("--message-id <id>", "Discord message id")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; id: string; messageId: string; json?: boolean }) =>
    runCliAction("ping.sent", options, () => runPingSentCommand(options), renderPingSentSuccess)
  );

  const coordinator = program.command("coordinator").description("Coordinator sessions (⭐ Signal, 🚦 Rowan): context budget for handoff before compaction, and handoff state (the state capsule, its journal, watcher subscriptions, verify and accept)");
  const coordinatorScope = (command: Command): Command => addJsonOption(command
    .requiredOption("--project <slug>", "Project slug, e.g. arcadia")
    .requiredOption("--role <role>", "Coordinator role, e.g. rowan or signal")
    .option("--workspace <path>", "Workspace path", defaultWorkspace()));
  coordinatorScope(coordinator.command("capsule")
    .description("Refresh and print the live capsule (<workspace>/coordinators/<project>/<role>/live.json) from canonical sources")
    .option("--check", "Exit 1 when the journal is stale, no next move is recorded, or a chat-only approval would be lost")
    .option("--markdown", "Print the handoff template rendering instead of a summary")
    .option("--repo <path>", "Repository checkout to read the Plan pointer and Decisions from (default: this checkout)", resolveInvocationPath)
  ).action((options: { workspace: string; project: string; role: string; check?: boolean; markdown?: boolean; repo?: string; json?: boolean }) =>
    runCliAction("coordinator.capsule", options, () => runCoordinatorCapsuleCommand(options), renderCoordinatorCapsuleSuccess)
  );
  coordinatorScope(coordinator.command("note")
    .description("Add one short judgement to the coordinator's journal (at most 20 kept). Advisory, never authority. Custody-guarded")
    .argument("<text...>", "The note (500 characters at most)")
    .option("--next-move", "Record this as the one exact next command instead of a journal entry")
    .option("--chat-approval", "Record a chat-only approval that will not carry across a handoff")
    .option("--pr <number>", "A PR this concerns; the capsule tracks its head, checks and verdict marker (repeatable)", collectRepeatable, [] as string[])
  ).action((text: string[], options: { workspace: string; project: string; role: string; nextMove?: boolean; chatApproval?: boolean; pr: string[]; json?: boolean }) =>
    runCliAction("coordinator.note", options, () => runCoordinatorNoteCommand({ ...options, text: text.join(" "), env: process.env }), renderCoordinatorNoteSuccess)
  );
  coordinatorScope(coordinator.command("subscribe")
    .description("Register a checked-in watcher command line with its cursor, or record every watcher a pinned snapshot lists as inherited (not registered by you; run each yourself, then register it with a plain subscribe). Custody-guarded")
    .argument("[command-line]", "The watcher's checked-in command line")
    .option("--cursor <cursor>", "The watcher's last event cursor")
    .option("--from-snapshot <sha>", "Record the watchers the snapshot with this sha lists as inherited, not yet registered (the incoming generation); starts no process")
  ).action((commandLine: string | undefined, options: { workspace: string; project: string; role: string; cursor?: string; fromSnapshot?: string; json?: boolean }) =>
    runCliAction("coordinator.subscribe", options, () => runCoordinatorSubscribeCommand({ ...options, commandLine, env: process.env }), renderCoordinatorSubscribeSuccess)
  );
  coordinatorScope(coordinator.command("verify")
    .description("Prove a launching generation has the whole state: snapshot sha, drift since the snapshot, watchers registered by this generation, including any the predecessor registered after the snapshot (exit 1 unless these pass), then journal, lost approvals and next move as warnings")
    .requiredOption("--generation <n>", "The launching generation", (value: string) => Number(value))
    .option("--snapshot-sha <sha>", "The sha the launch prompt pinned")
    .option("--repo <path>", "Repository checkout to read the Plan pointer and Decisions from (default: this checkout)", resolveInvocationPath)
  ).action((options: { workspace: string; project: string; role: string; generation: number; snapshotSha?: string; repo?: string; json?: boolean }) =>
    runCliAction("coordinator.verify", options, () => runCoordinatorVerifyCommand(options), renderCoordinatorVerifySuccess)
  );
  coordinatorScope(coordinator.command("accept")
    .description("Take custody as the incoming generation after a passing verify on the same sha within 10 minutes; the predecessor becomes handed_off. Custody-guarded")
    .requiredOption("--generation <n>", "The incoming generation", (value: string) => Number(value))
    .requiredOption("--snapshot-sha <sha>", "The sha the launch prompt pinned")
    .option("--repo <path>", "Primary checkout whose operator-scripts library the START press check reads (default: the main worktree)", resolveInvocationPath)
  ).action((options: { workspace: string; project: string; role: string; generation: number; snapshotSha: string; repo?: string; json?: boolean }) =>
    runCliAction("coordinator.accept", options, () => runCoordinatorAcceptCommand({ ...options, env: process.env }), renderCoordinatorAcceptSuccess)
  );
  coordinatorScope(coordinator.command("register")
    .description("Register a coordinator (rowan or signal, Claude Code) as the generation-1 custodian, bound to a verified Session: --challenge prints a nonce the Session's own transcript then carries, --confirm proves it and records the transcript's model. --correct fixes a registration the same way. Refuses a second registration")
    .option("--challenge", "Step 1: print a one-time nonce; run it from the Session being registered")
    .option("--confirm <nonce>", "Step 2: the nonce, with --session-id, --tier and --identity")
    .option("--session-id <id>", "The Claude Code session UUID being registered")
    .option("--tier <tier>", "light, standard or heavy (declared)")
    .option("--identity <label>", "The Session's resolved identity label (declared)")
    .option("--correct", "Correct the existing registration instead of creating it")
  ).action((options: { workspace: string; project: string; role: string; challenge?: boolean; confirm?: string; sessionId?: string; tier?: string; identity?: string; correct?: boolean; json?: boolean }) =>
    runCliAction("coordinator.register", options, () => runCoordinatorRegisterCommand(options), renderCoordinatorSessionBindSuccess)
  );
  coordinatorScope(coordinator.command("stand-down")
    .description("The current custodian records that it stands down for the launching successor; accept refuses until it does. A relay-launched custodian uses its custody token; a registered desktop one uses --challenge then --confirm with its own session id")
    .requiredOption("--successor <n>", "The launching successor generation", (value: string) => Number(value))
    .option("--challenge", "Desktop custodian step 1: print a one-time nonce")
    .option("--confirm <nonce>", "Desktop custodian step 2: the nonce, with --session-id")
    .option("--session-id <id>", "The custodian's recorded Claude Code session UUID")
  ).action((options: { workspace: string; project: string; role: string; successor: number; challenge?: boolean; confirm?: string; sessionId?: string; json?: boolean }) =>
    runCliAction("coordinator.stand-down", options, () => runCoordinatorStandDownCommand({ ...options, env: process.env }), renderCoordinatorStandDownSuccess)
  );
  coordinatorScope(coordinator.command("renew")
    .description("Launch one successor coordinator through the tmux launcher (same provider and model, Remote Control, verified prompt delivery, one retry, one attention ping on failure). Refuses until the standing relay Decision is on main. Custody-guarded")
    .option("--effort <effort>", "Reasoning effort key or native value", "e3_deep")
    .option("--repo <path>", "Repository the successor's worktree is cut from (default: the primary worktree of the repository you run it in; a tick or timer must pass it)", resolveInvocationPath)
  ).action((options: { workspace: string; project: string; role: string; effort?: string; repo?: string; json?: boolean }) =>
    runCliAction("coordinator.renew", options, () => runCoordinatorRenewCommand({ ...options, env: process.env }), renderCoordinatorRenewSuccess)
  );

  addJsonOption(coordinator.command("relay-sessions")
    .description("Read-only: the exact tmux sessions of registered, relay-launched, current coordinator custodians, and of each one's immediate handed-off predecessor until the host liveness timer stops it (at most 30 min after the accept), that START's no-competing-Session check tolerates (none during a handoff)")
    .requiredOption("--project <slug>", "Project slug, e.g. arcadia")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; project: string; json?: boolean }) =>
    runCliAction("coordinator.relay-sessions", options, () => runCoordinatorRelaySessionsCommand(options), renderCoordinatorRelaySessionsSuccess)
  );

  const nativeMail = program.command("native-mail").description("Local addressed mail between native coding-agent sessions on this machine (relationship/provenance records only; grants no authority)");
  addJsonOption(nativeMail.command("send")
    .description("Persist an immutable addressed status/report/request/reply message. Exact request-id replay returns the same message; changed-content replay refuses")
    .requiredOption("--request-id <id>", "Idempotency key for this exact message")
    .requiredOption("--kind <kind>", "status | report | request | reply")
    .requiredOption("--repository <path>", "Repository this coordination is scoped to")
    .requiredOption("--project-slug <slug>", "Project slug")
    .requiredOption("--plan-slug <slug>", "Plan slug")
    .requiredOption("--sender-incarnation <id>", "Sender's native session incarnation id")
    .requiredOption("--sender-generation <id>", "Sender's generation")
    .requiredOption("--recipient-incarnation <id>", "Recipient's native session incarnation id")
    .requiredOption("--recipient-generation <id>", "Recipient's generation")
    .requiredOption("--assignment-evidence <ref>", "Non-binding evidence the sender is assigned this Action, e.g. an Action id")
    .requiredOption("--receiver-checkpoint-capability <label>", "Explicit receiver capability this message requires")
    .option("--canonical-session-ref <ref>", "Optional canonical Session row reference")
    .option("--reply-to-id <id>", "Correlates a reply to the message it answers")
    .option("--resource-ref <ref>", "Resource reference (repeatable)", (value: string, previous: string[]) => [...previous, value], [] as string[])
    .option("--expires-at <iso>", "ISO instant after which this message is inert")
    .option("--body-json <json>", "Untrusted body as a JSON object; never executed or interpreted as a command")
    .option("--direction-request-id <id>", "Existing accepted direction to bind; never creates or approves one")
    .option("--direction-fingerprint <sha256>", "Exact accepted direction content/target fingerprint")
    .requiredOption("--actor <identity>", "Resolved agent identity sending this message")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: NativeMailSendOptions & { json?: boolean; resourceRef: string[] }) =>
    runCliAction("native-mail.send", options, () => runNativeMailSendCommand({ ...options, resourceRefs: options.resourceRef }), () => [])
  );
  addJsonOption(nativeMail.command("inbox")
    .description("Read-only exposure of messages addressed to this exact recipient generation within this Plan scope. Excludes disposed and expired messages")
    .requiredOption("--project-slug <slug>", "Project slug")
    .requiredOption("--plan-slug <slug>", "Plan slug")
    .requiredOption("--recipient-incarnation <id>", "This native session's incarnation id")
    .requiredOption("--recipient-generation <id>", "This native session's generation")
    .requiredOption("--actor <identity>", "Resolved agent identity polling")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: NativeMailInboxOptions & { json?: boolean }) =>
    runCliAction("native-mail.inbox", options, () => runNativeMailInboxCommand(options), () => [])
  );
  addJsonOption(nativeMail.command("ack")
    .description("Explicit receiver acknowledgment. Refuses wrong Plan, wrong recipient, stale generation, disposed, or expired")
    .requiredOption("--message-id <id>", "Mail message id")
    .requiredOption("--project-slug <slug>", "Project slug")
    .requiredOption("--plan-slug <slug>", "Plan slug")
    .requiredOption("--recipient-incarnation <id>", "This native session's incarnation id")
    .requiredOption("--recipient-generation <id>", "This native session's generation")
    .requiredOption("--actor <identity>", "Resolved agent identity acknowledging")
    .option("--compact-acknowledgment <text>", "Explicit compact recipient response; required for a direction")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: NativeMailAckOptions & { json?: boolean }) =>
    runCliAction("native-mail.ack", options, () => runNativeMailAckCommand(options), () => [])
  );
  addJsonOption(nativeMail.command("consume")
    .description("Record this receiver's explicit consumed-checkpoint attestation; not host authentication or work authority")
    .requiredOption("--message-id <id>", "Exact addressed message")
    .requiredOption("--request-id <id>", "Stable checkpoint receipt request")
    .requiredOption("--fingerprint <sha256>", "Exact direction content/target fingerprint read")
    .requiredOption("--project-slug <slug>", "Project scope")
    .requiredOption("--plan-slug <slug>", "Plan scope")
    .requiredOption("--recipient-incarnation <id>", "Recipient native lifetime")
    .requiredOption("--recipient-generation <id>", "Recipient generation")
    .requiredOption("--actor <identity>", "Recipient recording the assertion")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: NativeMailConsumeOptions & { json?: boolean }) => runCliAction("native-mail.consume", options, () => runNativeMailConsumeCommand(options), () => []));
  addJsonOption(nativeMail.command("record-recipient-state")
    .description("Retain an explicit observer attestation and evidence reference; never probes, pauses or restarts a recipient")
    .requiredOption("--message-id <id>", "Exact addressed message")
    .requiredOption("--request-id <id>", "Stable observation request")
    .requiredOption("--state <state>", "paused | stopped | running")
    .requiredOption("--evidence-reference <ref>", "Actual observation artifact/reference")
    .requiredOption("--project-slug <slug>", "Project scope")
    .requiredOption("--plan-slug <slug>", "Plan scope")
    .requiredOption("--recipient-incarnation <id>", "Observed native lifetime")
    .requiredOption("--recipient-generation <id>", "Observed generation")
    .requiredOption("--actor <identity>", "Observer recording the assertion")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: NativeMailRecipientStateOptions & { json?: boolean }) => runCliAction("native-mail.record-recipient-state", options, () => runNativeMailRecipientStateCommand(options), () => []));
  addJsonOption(nativeMail.command("report")
    .description("Self-report a result on an already-acknowledged message. Visibly self-reported; never a substitute for an independently checked verification receipt. Fences the same Plan/recipient/generation scope as ack")
    .requiredOption("--message-id <id>", "Mail message id")
    .requiredOption("--request-id <id>", "Idempotency key for this report")
    .requiredOption("--actor <identity>", "Resolved agent identity reporting")
    .requiredOption("--project-slug <slug>", "Project slug")
    .requiredOption("--plan-slug <slug>", "Plan slug")
    .requiredOption("--recipient-incarnation <id>", "This native session's incarnation id")
    .requiredOption("--recipient-generation <id>", "This native session's generation")
    .option("--result-json <json>", "Reported result as a JSON object")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: NativeMailReportOptions & { json?: boolean }) =>
    runCliAction("native-mail.report", options, () => runNativeMailReportCommand(options), () => [])
  );
  addJsonOption(nativeMail.command("verify")
    .description("Observe exact direction-correlated committed completion and canonical independent QA acceptance with --qa-decision-id; unsupported legacy effects still refuse. Never invokes QA or grants work authority")
    .requiredOption("--message-id <id>", "Mail message id")
    .requiredOption("--request-id <id>", "Idempotency key for this verification attempt")
    .option("--qa-decision-id <id>", "Canonical independent QA acceptance for the committed direction result")
    .requiredOption("--actor <identity>", "Resolved agent identity recording the check")
    .requiredOption("--project-slug <slug>", "Project slug")
    .requiredOption("--plan-slug <slug>", "Plan slug")
    .requiredOption("--recipient-incarnation <id>", "This native session's incarnation id")
    .requiredOption("--recipient-generation <id>", "This native session's generation")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: NativeMailVerifyOptions & { json?: boolean }) =>
    runCliAction("native-mail.verify", options, () => runNativeMailVerifyCommand(options), () => [])
  );
  addJsonOption(nativeMail.command("dispose")
    .description("Explicitly dispose a message. Before this, a crash between send and acknowledgment leaves it eligible for resend under its original request id. Fences the same Plan/recipient/generation scope as ack")
    .requiredOption("--message-id <id>", "Mail message id")
    .requiredOption("--request-id <id>", "Idempotency key for this disposal")
    .requiredOption("--actor <identity>", "Resolved agent identity disposing")
    .requiredOption("--project-slug <slug>", "Project slug")
    .requiredOption("--plan-slug <slug>", "Plan slug")
    .requiredOption("--recipient-incarnation <id>", "This native session's incarnation id")
    .requiredOption("--recipient-generation <id>", "This native session's generation")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: NativeMailDisposeOptions & { json?: boolean }) =>
    runCliAction("native-mail.dispose", options, () => runNativeMailDisposeCommand(options), () => [])
  );
  addJsonOption(nativeMail.command("status")
    .description("Distinguish persistence, exposure by inbox read, explicit receiver acknowledgment, and reported result (self-reported vs. independently checked effect verification)")
    .requiredOption("--message-id <id>", "Mail message id")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: NativeMailStatusOptions & { json?: boolean }) =>
    runCliAction("native-mail.status", options, () => runNativeMailStatusCommand(options), renderNativeMailStatusSuccess)
  );
  addJsonOption(nativeMail.command("overdue")
    .description("Read-only: unacknowledged mail older than the ack window, across recipients and generations, so a successor sees what is pending (undispatched, unacknowledged or stale)")
    .option("--project-slug <slug>", "Limit to one Project")
    .option("--ack-within-seconds <n>", "Acknowledgment window in seconds (default 60)")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: NativeMailOverdueOptions & { json?: boolean }) =>
    runCliAction("native-mail.overdue", options, () => runNativeMailOverdueCommand(options), renderNativeMailOverdueSuccess)
  );
  addJsonOption(nativeMail.command("relay")
    .description("Relay one acknowledged worker request to the operator through the ping outbox: only a blocker with readyAction, consequence and evidence pings; results and progress stay in the digest; a replay never pings twice")
    .requiredOption("--message-id <id>", "Acknowledged request mail id")
    .requiredOption("--project-slug <slug>", "Project slug")
    .requiredOption("--plan-slug <slug>", "Plan slug")
    .requiredOption("--recipient-incarnation <id>", "This coordinator's incarnation id")
    .requiredOption("--recipient-generation <id>", "This coordinator's generation")
    .requiredOption("--actor <identity>", "Resolved coordinator identity relaying")
    .option("--channel <alias>", "Ping channel alias")
    .option("--link <url>", "Link for the operator")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: NativeMailRelayOptions & { json?: boolean }) =>
    runCliAction("native-mail.relay", options, () => runNativeMailRelayCommand(options), renderNativeMailRelaySuccess)
  );
  addJsonOption(nativeMail.command("timing")
    .description("Read-only: emitted, acknowledged, queued and presented UTC times for one relayed mail")
    .requiredOption("--message-id <id>", "Mail message id")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: NativeMailTimingOptions & { json?: boolean }) =>
    runCliAction("native-mail.timing", options, () => runNativeMailTimingCommand(options), renderNativeMailTimingSuccess)
  );

  const action = program.command("action").description("Operate on governed Actions");
  addJsonOption(action.command("settle")
    .description("Complete the current governed Action from accepted operator evidence in one step")
    .option("--project <slug>", "Project slug (optional when the workspace has one active Project)")
    .option("--action <id>", "Explicit <slug/id> or <id>; defaults to the Project's current Action")
    .option("--note <text>", "One note applied to every acceptance criterion")
    .option("--notes-file <path>", "JSON array of per-criterion notes, aligned to the plan's order")
    .option("--dry-run", "Resolve and preview the settlement without applying it")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: {
    workspace: string; project?: string; action?: string; note?: string; notesFile?: string; dryRun?: boolean; json?: boolean;
  }) => runCliAction("action.settle", options, () => runActionSettleCommand(options), renderActionSettleSuccess));

  addJsonOption(
    askRule
      .command("test")
      .description("Preview matching, extraction, routing, and processing without writes")
      .argument("<request>", "Ask message to test")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--project <project>", "Explicit destination Project id, slug, or name")
  ).action((request: string, options: { workspace: string; project?: string; json?: boolean }) =>
    runCliAction(
      "ask-rule.test",
      options,
      () => runAskRuleTestCommand({ ...options, request }),
      renderAskRuleTestSuccess
    )
  );

  addJsonOption(
    program
    .command("capture")
      .description("Capture executable intent as a structured Action")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .requiredOption("--text <intent>", "Natural-language intent")
      .option("--project <project-id>", "Optional project id")
      .option("--milestone <milestone-id>", "Optional milestone id")
      .option("--expected-artifact <artifact>", "Optional expected artifact")
  ).action((options: {
    workspace: string;
    text: string;
    project?: string;
    milestone?: string;
    expectedArtifact?: string;
    json?: boolean;
  }) => runCliAction("capture", options, () => runCaptureCommand(options), renderCaptureSuccess));

  const schedule = program.command("schedule").description("Project work priority, GitHub projection, discovery, and recurring calendar triggers");
  for (const command of ["register", "recurring", "enable", "pause", "tick", "retry", "edit"] as const) {
    const descriptions = {
      register: "Register a recurring JSON definition, initially paused",
      recurring: "Read recurring schedules, next times and occurrence receipts",
      enable: "Enable a registered recurring proposal trigger",
      pause: "Pause a recurring trigger without deleting its receipts",
      tick: "Submit due recurring Action proposals without approving or executing them",
      retry: "Reset the retry budget for a failed occurrence",
      edit: "Change recurring timing with a fingerprint, preserving its receipts"
    };
    const subcommand = schedule.command(command).description(descriptions[command]);
    if (["register", "edit"].includes(command)) subcommand.requiredOption("--file <path>", "Schedule JSON definition");
    if (["enable", "pause", "retry", "edit"].includes(command)) subcommand.argument("<id>", "Recurring schedule id");
    if (["enable", "pause"].includes(command)) subcommand.option("--expected <fingerprint>", "Refuse a stale schedule change");
    if (command === "retry") subcommand.requiredOption("--occurrence <date>", "Failed occurrence date YYYY-MM-DD");
    addJsonOption(subcommand.option("--workspace <path>", "Workspace path", defaultWorkspace()));
    if (["enable", "pause", "retry", "edit"].includes(command)) {
      subcommand.action((id: string, options: { workspace: string; occurrence?: string; file?: string; expected?: string; json?: boolean }) =>
        runCliAction(`schedule.${command}`, options, () => runRecurringScheduleCommand(command, { ...options, id }), renderRecurringScheduleSuccess));
    } else {
      subcommand.action((options: { workspace: string; file?: string; json?: boolean }) =>
        runCliAction(`schedule.${command}`, options, () => runRecurringScheduleCommand(command, options), renderRecurringScheduleSuccess));
    }
  }
  addJsonOption(
    schedule
      .command("status")
      .description("Show every Project's canonical queue, next runnable Action, and GitHub projection state")
      .option("--project <slug>", "Limit to one Project")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; project?: string; json?: boolean }) =>
    runCliAction("schedule.status", options, () => runScheduleStatusCommand(options), renderScheduleStatusSuccess)
  );
  addJsonOption(
    schedule
      .command("log")
      .description("Show scheduling mutations: who moved what, from where to where, and why")
      .option("--project <slug>", "Limit to one Project")
      .option("--limit <n>", "Entries to show", "50")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; project?: string; limit: string; json?: boolean }) =>
    runCliAction("schedule.log", options, () => runScheduleLogCommand({ ...options, limit: Number(options.limit) }), renderScheduleLogSuccess)
  );
  addJsonOption(
    schedule
      .command("prioritize")
      .description("Set the cross-Project order the scheduler scans (first Project with runnable work wins)")
      .requiredOption("--order <slugs...>", "Project slugs in priority order")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; order: string[]; json?: boolean }) =>
    runCliAction("schedule.prioritize", options, () => runSchedulePrioritizeCommand(options), renderSchedulePrioritizeSuccess)
  );
  addJsonOption(
    schedule
      .command("classify")
      .description("Set an Action's scheduling class (interrupt, blocker, corrective, planned, follow_up) and recompute the queue")
      .requiredOption("--action <project/action>", "Action key")
      .requiredOption("--class <class>", "Scheduling class")
      .option("--request-id <id>", "Idempotency key", randomUUID())
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; action: string; class: string; requestId: string; json?: boolean }) =>
    runCliAction("schedule.classify", options, () => runScheduleClassifyCommand(options), renderScheduleClassifySuccess)
  );
  addJsonOption(
    schedule
      .command("discover")
      .description("Record work a coding Run discovered: a blocker, a corrective, or a follow-up")
      .requiredOption("--from <project/action>", "The Action whose Run discovered the work")
      .requiredOption("--kind <kind>", "blocker | corrective | follow_up")
      .requiredOption("--title <text>", "What must be done")
      .option("--acceptance <criterion...>", "Observable acceptance criteria", [])
      .option("--evidence <text>", "Where the discovery was observed")
      .requiredOption("--request-id <id>", "Idempotency key for this discovery")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; from: string; kind: string; title: string; acceptance: string[]; evidence?: string; requestId: string; json?: boolean }) =>
    runCliAction("schedule.discover", options, () => runScheduleDiscoverCommand(options), renderScheduleDiscoverSuccess)
  );
  addJsonOption(
    schedule
      .command("reconcile")
      .description("Read each linked GitHub board, apply operator card reorders, and re-project the canonical queue (preview unless --apply)")
      .option("--project <slug>", "Limit to one Project")
      .option("--apply", "Write accepted reorders, pointer moves, and board updates")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; project?: string; apply?: boolean; json?: boolean }) =>
    runCliAction("schedule.reconcile", options, () => runScheduleReconcileCommand(options), renderScheduleReconcileSuccess)
  );
  addJsonOption(
    schedule
      .command("resume")
      .description("Resume a Project paused by the failed-Run budget after its Decision is answered")
      .requiredOption("--project <slug>", "Project slug")
      .requiredOption("--reason <text>", "Why scheduling may continue")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; project: string; reason: string; json?: boolean }) =>
    runCliAction("schedule.resume", options, () => runScheduleResumeCommand(options), renderScheduleResumeSuccess)
  );
  const scheduleGitHub = schedule.command("github").description("Bind a Project to its GitHub Project board");
  addJsonOption(
    scheduleGitHub
      .command("link")
      .description("Link an existing GitHub Project (or --create one) as the Project's board")
      .requiredOption("--project <slug>", "Arcadia Project slug")
      .requiredOption("--owner <login>", "GitHub user or organization that owns the Project")
      .option("--number <n>", "Existing GitHub Project number")
      .option("--create", "Create the GitHub Project first")
      .option("--title <text>", "Title for a created GitHub Project")
      .option("--repository <owner/name>", "Repository Issues are created in (default: the Project repository's remote)")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; project: string; owner: string; number?: string; create?: boolean; title?: string; repository?: string; json?: boolean }) =>
    runCliAction(
      "schedule.github.link",
      options,
      () => runScheduleGitHubLinkCommand({ ...options, number: options.number === undefined ? undefined : Number(options.number) }),
      renderScheduleGitHubLinkSuccess
    )
  );

  const production = program.command("production").description("Managed production policy: the standing authorization for unattended admission");
  addJsonOption(
    production
      .command("status")
      .description("Show desired production state, authorized scope and live admissions")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("production.status", options, () => runProductionStatusCommand(options), renderProductionStatusSuccess)
  );
  addJsonOption(
    production
      .command("freeze-check")
      .description("Read-only: may a disruptive host step run now? Refuses while managed production is Active (rehearsal freeze window; for shell callers)")
      .argument("<operation>", `One of ${FREEZE_OPERATIONS.join(", ")}`)
      .option("--workspace <path>", "Workspace path")
  ).action((operation: string, options: { workspace?: string; json?: boolean }) =>
    runCliAction("production.freeze-check", options, () => runProductionFreezeCheckCommand({ operation, workspace: options.workspace }), renderProductionFreezeCheckSuccess)
  );
  addJsonOption(
    production
      .command("liveness-check")
      .description("One timer run: page once when the worker stops making progress while production is Active, and once when it recovers; then the momentum alarm: page once when the critical path idles past the threshold or no Momentum Keeper heartbeat is live while a run window is open, and once when each clears; then stop a handed-off predecessor coordinator's tmux after its successor accepted, only by its exact recorded name and pane session id (#3029); then queue the morning overnight report once per night and page once per night period when production is Active with no merge and no park for 3 hours. Restarts and starts nothing")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--stale-seconds <seconds>", `Silence that counts as stuck, outside a code review (default ${LIVENESS_DEFAULT_STALE_SECONDS})`)
      .option("--idle-minutes <minutes>", `Critical-path idle that pages while a run window is open (default ${MOMENTUM_DEFAULT_IDLE_MINUTES})`)
      .option("--keeper-grace-minutes <minutes>", `How long past its armed-until a keeper heartbeat may lapse before it pages (default ${KEEPER_DEFAULT_GRACE_MINUTES})`)
      .option("--ready-floor <count>", `Ready Actions below which the duty alarm pages once per episode (default ${DUTY_READY_FLOOR_DEFAULT}, uncalibrated)`)
      .option("--duty-off-alarm", "Also page once when production is Off with nothing eligible (off by default: a quiet night pages nobody)")
      .option("--successor-press", "While a standing grant is open, also mint, check and press the next START card after each clean batch (a refusal pages once and ends the step for that grant)")
      .option("--dashboard-url <url>", "Dashboard base for the /production link (default ARCADIA_DASHBOARD_URL)")
  ).action((options: { workspace: string; staleSeconds?: string; idleMinutes?: string; keeperGraceMinutes?: string; readyFloor?: string; dutyOffAlarm?: boolean; successorPress?: boolean; dashboardUrl?: string; json?: boolean }) =>
    runCliAction("production.liveness-check", options, () => runProductionLivenessTimerCommand(options), renderProductionLivenessTimerSuccess)
  );
  addJsonOption(
    production
      .command("overnight-report")
      .description("Read-only: one night's report (9 PM to 8 AM Pacific), first line heartbeat age; each worker merge, counted by the worker's merge receipt and never by branch name, is re-read from GitHub; states the night's worker-merge count and the empty nights among the last seven. Pings nobody, writes nothing")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--night <date>", "The night starting 9 PM Pacific on this date, YYYY-MM-DD (default: the last night that has ended)")
      .option("--release <sha>", "The go-broker release whose classifier re-classifies each diff (default: the running worker's release)")
  ).action((options: { workspace: string; night?: string; release?: string; json?: boolean }) =>
    runCliAction("production.overnight-report", options, () => runProductionOvernightReportCommand(options), renderProductionOvernightReportSuccess)
  );
  addJsonOption(
    production
      .command("keeper-heartbeat")
      .description("The Momentum Keeper's heartbeat: write its armed-until file, saying it is live and will wake again within --minutes. Writes that one file (and the usual activity row); pings nobody, starts nothing")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--minutes <minutes>", `Until the keeper's next wake, at most ${KEEPER_MAX_HEARTBEAT_MINUTES} (default ${KEEPER_DEFAULT_HEARTBEAT_MINUTES})`)
      .option("--session <name>", "The keeper session's name, for the alarm's recovery line")
  ).action((options: { workspace: string; minutes?: string; session?: string; json?: boolean }) =>
    runCliAction("production.keeper-heartbeat", options, () => runKeeperHeartbeatCommand(options), renderKeeperHeartbeatSuccess)
  );
  const keeper = program.command("keeper").description("The Momentum Keeper as a background host session (Decision 0188 B): start, status, stop. Not wired to production activation");
  addJsonOption(
    keeper
      .command("start")
      .description("Launch ONE Momentum Keeper: `claude --bg --remote-control` with the checked-in brief (docs/agent-guidance/momentum-keeper-brief.md). Refuses while a keeper is live; records the launch; never uses tmux")
      .requiredOption("--supervisor <session-id>", "The supervising session's id, substituted into the brief")
      .option("--model <model>", `Model alias or id (default ${KEEPER_DEFAULT_MODEL})`)
      .option("--dry-run", "Print the exact command and change nothing")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--wakes-dir <path>", "Armed-until heartbeat files (default <workspace>/.arcadia/armed-wakes)")
  ).action((options: { workspace: string; supervisor: string; model?: string; dryRun?: boolean; wakesDir?: string; json?: boolean }) =>
    runCliAction("keeper.start", options, () => runKeeperStartCommand(options), renderKeeperStartSuccess)
  );
  addJsonOption(
    keeper
      .command("status")
      .description("Read-only: the launch record, whether `claude agents` lists the session, and the heartbeat's freshness")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--wakes-dir <path>", "Armed-until heartbeat files (default <workspace>/.arcadia/armed-wakes)")
  ).action((options: { workspace: string; wakesDir?: string; json?: boolean }) =>
    runCliAction("keeper.status", options, () => runKeeperStatusCommand(options), renderKeeperStatusSuccess)
  );
  addJsonOption(
    keeper
      .command("stop")
      .description("Stop the recorded keeper with `claude stop <id>` and mark the record stopped; its conversation is kept. A session claude no longer knows is closed in the record too")
      .option("--forget", "Mark the record stopped without calling claude (the session is already gone)")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; forget?: boolean; json?: boolean }) =>
    runCliAction("keeper.stop", options, () => runKeeperStopCommand(options), renderKeeperStopSuccess)
  );
  addJsonOption(
    production
      .command("idle-front")
      .description("Read-only: critical-path idle minutes by cause and whether any wake is armed; prints one JSON row then timeline events as NDJSON. Pings nobody, writes nothing")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--wakes-dir <path>", "Armed-until heartbeat files (default <workspace>/.arcadia/armed-wakes)")
      .option("--expect-wake <session-or-role>", "A session or role that should hold an armed wake (repeatable)", (value: string, previous: string[] = []) => [...previous, value])
      .option("--tap-ready-at <time>", "When a one-tap operator item (e.g. a START card) became ready, if no reader here sees it")
      .option("--route-at <time>", "When a route for the current block was recorded")
  ).action((options: { workspace: string; wakesDir?: string; expectWake?: string[]; tapReadyAt?: string; routeAt?: string; json?: boolean }) =>
    runCliAction("production.idle-front", options, () => runProductionIdleFrontCommand(options), renderProductionIdleFrontSuccess)
  );
  addJsonOption(
    coordinator
      .command("budget")
      .description("Read-only: each live coordinator's context occupancy from its own transcript, its level (Decision 0284 A in input tokens: prepare 200k, due 260k, forced 320k, ceiling 400k, each lowered to 50/60/75/90% of a window too small for it; or unmeasured) and the pages the liveness timer already sent. Run it at each wake; writes, pings and starts nothing")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--session <id>", "This session's id (default CLAUDE_CODE_SESSION_ID or CODEX_THREAD_ID)")
  ).action((options: { workspace: string; session?: string; json?: boolean }) =>
    runCliAction("coordinator.budget", options, () => runCoordinatorBudgetCommand(options), renderCoordinatorBudgetSuccess)
  );
  addJsonOption(
    production
      .command("runtime-check")
      .description("Read-only: is the installed broker release current against the repository HEAD? Reports; never refuses on a stale result")
      .option("--repository <path>", "Repository to compare against (default: git toplevel of the current directory)")
  ).action((options: { repository?: string; json?: boolean }) =>
    runCliAction("production.runtime-check", options, () => runProductionRuntimeCheckCommand({ repository: options.repository }), renderProductionRuntimeCheckSuccess)
  );
  addJsonOption(
    production
      .command("preview")
      .description("Preview exactly what activation would authorize; writes nothing")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--project <slug>", "Project to include (repeatable)", collectRepeatable, [])
      .option("--plan <project/plan>", "Plan to include (repeatable; default every Plan of the named Projects)", collectRepeatable, [])
      .option("--action <project/action>", "Exact Action allowlist (repeatable; default every queued Action of the Plans). Only narrows, never adds", collectRepeatable, [])
      .option("--provider <name>", "Permitted coding-agent provider (repeatable)", collectRepeatable, [])
      .option("--intent <text>", "The operator's whole-Plan intent, carried in the policy scope")
      .option("--concurrency <n>", "Maximum concurrent admitted Sessions", "1")
      .option("--transitions <list>", "Delegated mechanics: validation,acceptance,pointer (the default), none, or any list that may add packet_approval (never implied; Decision 0072)")
      .option("--remote-preservation", "Also push preserved candidate branches and open their draft pull requests (never marks a PR ready or merges); omitted keeps preservation LOCAL ONLY")
      .option("--integration-grant-decision <ref>", "Decision authorizing bounded candidate integration (Decision 0058)")
      .option("--integration-grant-expires-at <iso>", "Expiry instant for the candidate-integration grant")
      .option("--integration-grant-action <project/action>", "Action the grant covers (repeatable; default the scope's Actions)", collectRepeatable, [])
      .option("--integration-grant-merge-pull-request", "Opt in (default off): the worker merges a covered candidate's PR on GitHub at its exact independently reviewed head when checks are green and it is not authority-adjacent (Decision 0097); needs the grant and --remote-preservation")
      .option("--rehearsal-exception-expires-at <iso>", "Expiry instant for the concurrency gate's rehearsal exception (prove-concurrent-ready-set-admission only)")
      .option("--packet-approval-expires-at <iso>", "Expiry instant for the packet_approval delegation; required when --transitions names it (Decision 0072)")
  ).action((options: ProductionCliOptions) =>
    runCliAction("production.preview", options, () => runProductionPreviewCommand(options), renderProductionPreviewSuccess)
  );
  addJsonOption(
    production
      .command("activate")
      .description("Grant the standing authorization shown by preview")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--project <slug>", "Project to include (repeatable)", collectRepeatable, [])
      .option("--plan <project/plan>", "Plan to include (repeatable)", collectRepeatable, [])
      .option("--action <project/action>", "Exact Action allowlist (repeatable; default every queued Action of the Plans). Only narrows, never adds", collectRepeatable, [])
      .option("--provider <name>", "Permitted coding-agent provider (repeatable)", collectRepeatable, [])
      .option("--intent <text>", "The operator's whole-Plan intent, carried in the policy scope")
      .option("--concurrency <n>", "Maximum concurrent admitted Sessions", "1")
      .option("--transitions <list>", "Delegated mechanics: validation,acceptance,pointer (the default), none, or any list that may add packet_approval (never implied; Decision 0072)")
      .option("--remote-preservation", "Also push preserved candidate branches and open their draft pull requests (never marks a PR ready or merges); omitted keeps preservation LOCAL ONLY")
      .option("--integration-grant-decision <ref>", "Decision authorizing bounded candidate integration (Decision 0058)")
      .option("--integration-grant-expires-at <iso>", "Expiry instant for the candidate-integration grant")
      .option("--integration-grant-action <project/action>", "Action the grant covers (repeatable; default the scope's Actions)", collectRepeatable, [])
      .option("--integration-grant-merge-pull-request", "Opt in (default off): the worker merges a covered candidate's PR on GitHub at its exact independently reviewed head when checks are green and it is not authority-adjacent (Decision 0097); needs the grant and --remote-preservation")
      .option("--rehearsal-exception-expires-at <iso>", "Expiry instant for the concurrency gate's rehearsal exception (prove-concurrent-ready-set-admission only)")
      .option("--packet-approval-expires-at <iso>", "Expiry instant for the packet_approval delegation; required when --transitions names it (Decision 0072)")
      .requiredOption("--request-id <id>", "Idempotency key for this grant")
      .requiredOption("--granted-by <who>", "Operator granting the authorization")
      .option("--decision <ref>", "Authorizing Decision reference")
      .option("--expected-revision <n>", "Policy revision the preview showed (its expectedRevision)")
      .option("--require-current-runtime", "Refuse a new grant unless the installed broker release is current against the repository HEAD (replays still replay)")
      .option("--repository <path>", "Repository for --require-current-runtime (default: git toplevel of the current directory)")
      // The flag's earlier spelling, kept so existing callers keep working (Issue #609).
      .addOption(new Option("--expect-revision <n>").hideHelp())
  ).action((options: ProductionCliOptions & { requestId: string; grantedBy: string; decision?: string; expectedRevision?: string; expectRevision?: string; requireCurrentRuntime?: boolean; repository?: string }) =>
    runCliAction("production.activate", options, () => runProductionActivateCommand(options), renderProductionTransitionSuccess)
  );
  addJsonOption(
    production
      .command("reactivate-preview")
      .description("Preview replaying the configuration Off retained into a fresh epoch; writes nothing")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("production.reactivate-preview", options, () => runProductionReactivatePreviewCommand(options), renderProductionReactivatePreviewSuccess)
  );
  addJsonOption(
    production
      .command("reactivate")
      .description("Replay the saved reviewed configuration into a fresh epoch, or refuse with the exact drift reason")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .requiredOption("--request-id <id>", "Idempotency key for this grant")
      .requiredOption("--granted-by <who>", "Operator granting the authorization")
      .option("--decision <ref>", "Authorizing Decision reference")
      .requiredOption("--expected-revision <n>", "Policy revision from `reactivate-preview` (expected.policyRevision)")
      .requiredOption("--expected-configuration-revision <n>", "Saved configuration revision from `reactivate-preview`")
      .requiredOption("--expected-fingerprint <sha>", "Saved configuration fingerprint from `reactivate-preview`")
  ).action((options: { workspace: string; requestId: string; grantedBy: string; decision?: string; expectedRevision?: string; expectedConfigurationRevision?: string; expectedFingerprint?: string; json?: boolean }) =>
    runCliAction("production.reactivate", options, () => runProductionReactivateCommand(options), renderProductionTransitionSuccess)
  );
  addJsonOption(
    production
      .command("deactivate")
      .description("Switch managed production Off: stop new admissions, let committed work finish")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--request-id <id>", "Idempotency key for this revocation (starts with a letter or digit)")
      .option("--rowan-off <slug>", "Rowan's own Off: records the request id rowan-off-<slug>; the only route for it")
      .option("--reason <text>", "Why production was switched Off")
  ).action((options: { workspace: string; requestId?: string; rowanOff?: string; reason?: string; json?: boolean }) =>
    runCliAction("production.deactivate", options, () => runProductionDeactivateCommand(options), renderProductionTransitionSuccess)
  );
  addJsonOption(
    production
      .command("reset-repair-budget <actionKey>")
      .description("Reset an Action's exhausted repair budget after fixing what made every launch attempt fail")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--expect-kind <kind>", "Only reset when the Action's recorded blocker is of this kind (a no-op when it is already gone)")
  ).action((actionKey: string, options: { workspace: string; expectKind?: string; json?: boolean }) =>
    runCliAction(
      "production.reset-repair-budget",
      options,
      () => runProductionResetRepairBudgetCommand({ workspace: options.workspace, actionKey, expectKind: options.expectKind }),
      renderProductionResetRepairBudgetSuccess
    )
  );

  interface CapacityAttestActionOptions {
    workspace: string;
    provider: string;
    grantedBy: string;
    usagePolicy?: string;
    window?: string[];
    hours?: string;
    note?: string;
    json?: boolean;
  }

  const capacity = addJsonOption(
    production
      .command("capacity", { isDefault: false })
      .description("Show observed provider capacity and the unattended admission decision it supports")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--refresh", "Refresh provider observations first (network reads only; no model calls)")
  );
  capacity.action((options: { workspace: string; refresh?: boolean; json?: boolean }) =>
    runCliAction("production.capacity", options, () => runCapacityStatusCommand(options), renderCapacityStatusSuccess)
  );
  addJsonOption(
    capacity
      .command("attest")
      .description("Record a bounded, attended operator capacity receipt; never unattended proof")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .requiredOption("--provider <id>", "Coding-agent provider id, e.g. codex-cli")
      .requiredOption("--granted-by <who>", "Operator confirming the observed capacity")
      .option("--usage-policy <mode>", "included or paid", "included")
      .option("--window <label:usedPercent[:resetsAtIso]>", "A window the provider actually reports (repeatable)", collectRepeatable, [])
      .option("--hours <n>", "How long the attestation stands, capped by the receipt limit", "1")
      .option("--note <text>", "What the operator actually looked at")
  ).action((options: CapacityAttestActionOptions, cmd: Command) => {
    // `capacity` (the parent command) is itself directly invocable and
    // redeclares --json/--workspace for its own action, so Commander's
    // parser consumes those flags at the parent level before this
    // subcommand ever sees them — `options` here silently lacks them no
    // matter what the operator passed. `optsWithGlobals()` walks back up
    // the command chain and recovers the value from wherever it actually
    // landed.
    const merged: CapacityAttestActionOptions = cmd.optsWithGlobals();
    return runCliAction("production.capacity.attest", merged, () => runCapacityAttestCommand(merged), renderCapacityAttestSuccess);
  });

  const backBurner = program.command("back-burner").description("List and manage Back Burner items");
  addJsonOption(
    backBurner
      .command("list")
      .description("List Back Burner items")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--status <status>", "Status filter: incubating, opportunistic, promoted, archived, all")
      .option("--fired <state>", "Condition filter: yes, no, all", "all")
      .option("--project <project>", "Project id or slug filter")
      .option("--tag <tag>", "Facet tag filter")
      .option("--group-by <facet>", "Group by: fired, project, tag, none", "fired")
  ).action((options: { workspace: string; status?: string; fired?: string; project?: string; tag?: string; groupBy?: string; json?: boolean }) =>
    runCliAction(
      "back-burner.list",
      options,
      () => runBackBurnerListCommand({
        ...options,
        status: options.status as Parameters<typeof runBackBurnerListCommand>[0]["status"],
        fired: parseFiredFilter(options.fired),
        tag: options.tag as Parameters<typeof runBackBurnerListCommand>[0]["tag"],
        groupBy: parseBackBurnerGroup(options.groupBy)
      }),
      renderBackBurnerListSuccess
    )
  );
  addJsonOption(
    backBurner
      .command("show")
      .description("Show one Back Burner item")
      .argument("<id>", "Back Burner item id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((id: string, options: { workspace: string; json?: boolean }) =>
    runCliAction("back-burner.show", options, () => runBackBurnerShowCommand({ ...options, id }), renderBackBurnerShowSuccess)
  );
  addJsonOption(
    backBurner
      .command("promote")
      .description("Promote a Back Burner item to an Action")
      .argument("<id>", "Back Burner item id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--title <title>", "Action title")
      .option("--project <project-id>", "Optional project id")
      .option("--next-action <text>", "Action next action")
      .option("--classification <classification>", "Legacy alias for --responsibility")
      .option("--responsibility <responsibility>", "Responsibility: autonomous or agent")
  ).action((id: string, options: {
    workspace: string;
    title?: string;
    project?: string;
    nextAction?: string;
    classification?: string;
    responsibility?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "back-burner.promote",
      options,
      () => {
        const normalized = normalizeResponsibilityOption(options);
        return runBackBurnerPromoteCommand({
          ...normalized,
          id,
          classification: normalized.classification as Parameters<typeof runBackBurnerPromoteCommand>[0]["classification"]
        });
      },
      renderBackBurnerPromoteSuccess
    )
  );
  addJsonOption(
    backBurner
      .command("archive")
      .description("Archive a Back Burner item")
      .argument("<id>", "Back Burner item id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((id: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "back-burner.archive",
      options,
      () => runBackBurnerArchiveCommand({ ...options, id }),
      renderBackBurnerArchiveSuccess
    )
  );

  const defect = program
    .command("defect")
    .description("Record and inspect durable defect signals")
    .argument("[summary]", "One-line defect summary")
    .option("--project <project>", "Project id or slug; defaults to the enclosing Project")
    .option("--source <source>", "Ingress source for the signal (default: cli.defect)")
    .option("--evidence <text>", "Optional evidence; repeatable", collectRepeatable, [])
    .option("--revision <sha>", "Repository revision to record (default: current HEAD)")
    .option("--workspace <path>", "Workspace path", defaultWorkspace());
  addJsonOption(defect).action((summary: string | undefined, options: {
    workspace: string;
    project?: string;
    source?: string;
    evidence: string[];
    revision?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "defect.record",
      options,
      () => {
        const text = summary?.trim();
        if (!text) {
          throw validationError("A defect summary is required: arcadia defect \"<summary>\".", {});
        }
        return runDefectIntakeCommand({ ...options, summary: text });
      },
      renderDefectIntakeSuccess
    )
  );
  // `defect` (the parent) is directly invocable and declares --json/--workspace
  // and --project for its own action, so Commander consumes those flags at the
  // parent level before the subcommands see them. `optsWithGlobals()` recovers
  // them from wherever they landed, the same fix `production capacity attest`
  // uses.
  addJsonOption(
    defect.command("list").description("List recorded defect signals")
  ).action((_options: unknown, cmd: Command) => {
    const merged: { workspace: string; project?: string; json?: boolean } = cmd.optsWithGlobals();
    return runCliAction("defect.list", merged, () => runDefectListCommand(merged), renderDefectListSuccess);
  });
  addJsonOption(
    defect
      .command("show")
      .description("Show one defect signal")
      .argument("<id>", "Defect signal id")
  ).action((id: string, _options: unknown, cmd: Command) => {
    const merged: { workspace: string; json?: boolean } = cmd.optsWithGlobals();
    return runCliAction("defect.show", merged, () => runDefectShowCommand({ ...merged, id }), renderDefectShowSuccess);
  });

  const design = program.command("design").description("Check Arcadia Design records and field guides (read-only)");
  addJsonOption(
    design
      .command("check")
      .description("Validate a design record or field guide; reports every problem and prints the record hash")
      .argument("<path>", "record.yaml or a field guide .yaml")
      .option("--ready", "Also apply the ready gate to a design record")
      .option("--matrix", "Print the derived matrix of a design record")
      .option("--workspace <path>", "Workspace used to verify workspace-retained sources", defaultWorkspace())
  ).action((file: string, options: { ready?: boolean; matrix?: boolean; workspace?: string; json?: boolean }) =>
    runCliAction("design.check", options, () => runDesignCheckCommand({ ...options, path: file }), renderDesignCheckSuccess)
  );

  const learn = program
    .command("learn")
    .description("Capture and inspect durable, zero-model lessons")
    .argument("[text]", "Exact lesson text to capture")
    .option("--scope <scope>", "`arcadia` or `project:<slug>`; defaults to the invoking Project")
    .option("--provenance <kind>", "operator_statement, observation, inference, or imported")
    .option("--confidence <level>", "high, medium, or low")
    .option("--freshness <state>", "current, stale, retracted, or superseded")
    .option("--evidence <text>", "Evidence to retain; repeatable", collectRepeatable, [])
    .option("--revision <sha>", "Repository revision that produced this lesson")
    .option("--source-ref <ref>", "Stable source reference")
    .option("--workspace <path>", "Workspace path", defaultWorkspace());
  addJsonOption(learn).action((text: string | undefined, options: { workspace: string; scope?: string; provenance?: string; confidence?: string; freshness?: string; evidence: string[]; revision?: string; sourceRef?: string; json?: boolean }) => {
    if (!text) throw validationError("A lesson is required: arcadia learn \"<text>\".", {});
    return runCliAction("learn.capture", options, () => runLearnCaptureCommand({ ...options, scope: resolveLessonScope(options.scope), text, provenance: options.provenance as Parameters<typeof runLearnCaptureCommand>[0]["provenance"], confidence: options.confidence as Parameters<typeof runLearnCaptureCommand>[0]["confidence"], freshness: options.freshness as Parameters<typeof runLearnCaptureCommand>[0]["freshness"] }), renderLearnCaptureSuccess);
  });
  addJsonOption(learn.command("search").argument("<query>", "Text to find in retained lessons"))
    .action((query: string, _options: unknown, cmd: Command) => {
      const options: { workspace: string; scope?: string; json?: boolean } = cmd.optsWithGlobals();
      return runCliAction("learn.search", options, () => runLearnSearchCommand({ ...options, scope: resolveLessonScope(options.scope), query }), renderLearnSearchSuccess);
    });
  addJsonOption(learn.command("show").argument("<id>", "Stable lesson id"))
    .action((id: string, _options: unknown, cmd: Command) => {
      const options: { workspace: string; scope?: string; json?: boolean } = cmd.optsWithGlobals();
      return runCliAction("learn.show", options, () => runLearnShowCommand({ ...options, scope: resolveLessonScope(options.scope), id }), renderLearnShowSuccess);
    });
  addJsonOption(learn.command("correct").argument("<id>", "Stable lesson id").argument("<text>", "Exact replacement text").option("--retract", "Mark the former advice retracted while preserving its version"))
    .action((id: string, text: string, options: { retract?: boolean; json?: boolean }, cmd: Command) => {
      const parent: { workspace: string; scope?: string; provenance?: string; confidence?: string; freshness?: string; evidence?: string[]; revision?: string; sourceRef?: string; json?: boolean } = cmd.optsWithGlobals();
      const merged = { ...parent, ...options };
      return runCliAction("learn.correct", merged, () => runLearnCorrectCommand({ ...merged, scope: resolveLessonScope(merged.scope), id, text, retract: merged.retract, provenance: merged.provenance as Parameters<typeof runLearnCorrectCommand>[0]["provenance"], confidence: merged.confidence as Parameters<typeof runLearnCorrectCommand>[0]["confidence"], freshness: merged.freshness as Parameters<typeof runLearnCorrectCommand>[0]["freshness"] }), renderLearnShowSuccess);
    });
  addJsonOption(learn.command("import-notes").requiredOption("--file <path>", "Notes To Self Markdown file", resolveInvocationPath))
    .action((options: { file: string; json?: boolean }, cmd: Command) => {
      const parent: { workspace: string; scope?: string; revision?: string; sourceRef?: string; json?: boolean } = cmd.optsWithGlobals();
      const merged = { ...parent, ...options };
      return runCliAction("learn.import-notes", merged, () => {
        const markdown = readContainedLessonFile(merged.file);
        return runLearnImportNotesCommand({ ...merged, scope: resolveLessonScope(merged.scope), markdown, sourceRef: merged.sourceRef ?? merged.file });
      }, renderLearnImportSuccess);
    });
  addJsonOption(learn.command("import-history").requiredOption("--file <path>", "Notes To Self file whose Git history to retain", resolveInvocationPath))
    .action((options: { file: string; json?: boolean }, cmd: Command) => {
      const parent: { workspace: string; scope?: string; json?: boolean } = cmd.optsWithGlobals();
      const merged = { ...parent, ...options };
      return runCliAction("learn.import-history", merged, () => {
        const history = readContainedLessonHistory(merged.file);
        return runLearnImportHistoryCommand({ workspace: merged.workspace, scope: resolveLessonScope(merged.scope), ...history });
      }, (response) => [`Imported: ${response.data.imported}`, `Snapshots: ${response.data.snapshots}`, response.data.shallowGap ? "History gap: repository is shallow" : "History complete as locally available"]);
    });
  addJsonOption(learn.command("export").option("--file <path>", "Write a lossless JSON export to this path", resolveInvocationPath))
    .action((options: { file?: string; json?: boolean }, cmd: Command) => {
      const parent: { workspace: string; scope?: string; json?: boolean } = cmd.optsWithGlobals();
      const merged = { ...parent, ...options };
      return runCliAction("learn.export", merged, () => {
        const response = runLearnExportCommand({ ...merged, scope: resolveLessonScope(merged.scope) });
        if (merged.file) writeFileSync(merged.file, serializedLessonExport(response.data), { encoding: "utf8", flag: "wx" });
        return response;
      }, (response) => [merged.file ? `Exported ${response.data.lessons.length} lesson(s): ${merged.file}` : serializedLessonExport(response.data)]);
    });
  addJsonOption(learn.command("restore").requiredOption("--file <path>", "Lossless lesson export JSON", resolveInvocationPath))
    .action((options: { file: string; json?: boolean }, cmd: Command) => {
      const parent: { workspace: string; scope?: string; json?: boolean } = cmd.optsWithGlobals();
      const merged = { ...parent, ...options };
      return runCliAction("learn.restore", merged, () => {
        const payload = JSON.parse(readFileSync(merged.file, "utf8"));
        return runLearnRestoreCommand({ workspace: merged.workspace, scope: resolveLessonScope(merged.scope), payload });
      }, renderLearnRestoreSuccess);
    });
  addJsonOption(learn.command("cache-maintain").requiredOption("--file <path>", "Current Notes To Self file", resolveInvocationPath).option("--evict <lesson-id>", "Explicit retained lesson id to remove from the hot cache").option("--apply", "Write the planned cache update after a byte check"))
    .action((options: { file: string; evict?: string; apply?: boolean; json?: boolean }, cmd: Command) => {
      const parent: { workspace: string; scope?: string; json?: boolean } = cmd.optsWithGlobals();
      const merged = { ...parent, ...options };
      return runCliAction("learn.cache-maintain", merged, () => {
        const source = readContainedLessonFile(merged.file);
        const response = runLearnCacheMaintainCommand({ workspace: merged.workspace, scope: resolveLessonScope(merged.scope), markdown: source, sourceRef: merged.file, evictId: merged.evict });
        if (merged.apply && response.data.updatedMarkdown !== null) installLosslessCacheReplacement(merged.workspace, merged.file, source, response.data.updatedMarkdown, merged.scope);
        return response;
      }, (response) => [`Imported: ${response.data.imported}`, `Cache entries: ${response.data.entryCount}`, response.data.evictedId ? `Evicted: ${response.data.evictedId}` : "No cache entry removed"]);
    });

  const feedback = program.command("feedback").description("Record and list Decisions on Ask responses");
  addJsonOption(
    feedback
      .command("record")
      .description("Record a thumbs-up or thumbs-down Decision on an Ask response")
      .argument("<ask-request-id>", "Ask Request id")
      .requiredOption("--decision <up|down>", "Feedback decision: up or down")
      .option("--note <text>", "Optional note explaining the feedback")
      .option("--source-ingress <source>", "Ingress source for audit trails")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((askRequestId: string, options: {
    workspace: string;
    decision: string;
    note?: string;
    sourceIngress?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "feedback.record",
      options,
      () => {
        if (options.decision !== "up" && options.decision !== "down") {
          throw validationError("--decision must be 'up' or 'down'.", { decision: options.decision });
        }
        return runFeedbackRecordCommand({ ...options, askRequestId, decision: options.decision });
      },
      renderFeedbackRecordSuccess
    )
  );
  addJsonOption(
    feedback
      .command("list")
      .description("List recent Ask response Decisions")
      .option("--limit <n>", "Maximum number of items to return", "50")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; limit?: string; json?: boolean }) =>
    runCliAction(
      "feedback.list",
      options,
      () => runFeedbackListCommand({ ...options, limit: options.limit ? Number(options.limit) : undefined }),
      renderFeedbackListSuccess
    )
  );

  const experiment = program.command("experiment").description("Experiment commands");
  addJsonOption(
    experiment
      .command("brief")
      .description("Create a deterministic experiment brief Artifact and Decision")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .requiredOption("--project <project>", "Project id, slug, exact name, or alias")
      .requiredOption("--opportunity <text>", "Opportunity being considered")
      .requiredOption("--hypothesis <text>", "Hypothesis being tested")
      .requiredOption("--metric <text>", "Primary metric")
      .option("--baseline <text>", "Known baseline; defaults to Baseline unknown")
      .requiredOption("--evidence-needed <text>", "Evidence that must be collected")
      .requiredOption("--decision-criteria <text>", "Decision criteria")
      .requiredOption("--recommended-next-action <text>", "Recommended next Action")
      .option("--source-back-burner-item-id <id>", "Optional source Back Burner item id")
  ).action((options: {
    workspace: string;
    project: string;
    opportunity: string;
    hypothesis: string;
    metric: string;
    baseline?: string;
    evidenceNeeded: string;
    decisionCriteria: string;
    recommendedNextAction: string;
    sourceBackBurnerItemId?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "experiment.brief",
      options,
      () => runExperimentBriefCommand(options),
      renderExperimentBriefSuccess
    )
  );

  const project = program.command("project").description("Project commands");
  addJsonOption(
    project
      .command("create")
      .description("Create a project with built-in defaults")
      .argument("[name]", "Project name")
      .argument("[path]", "Optional project path")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((name: string | undefined, projectPath: string | undefined, options: { workspace?: string; json?: boolean }) => {
    const resolved = resolveProjectCreateArguments(name, projectPath, options);
    return runCliAction(
      "project.create",
      resolved.options,
      () => runProjectCreateCommand(resolved.commandOptions),
      renderProjectCreateSuccess
    );
  });
  addJsonOption(
    project
      .command("prepare")
      .description("Turn an explicit software-Project idea into governed, approval-ready planning work")
      .argument("<name>", "Project name")
      .argument("<idea>", "Free-form project idea")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--path <path>", "Repository path; defaults to the workspace Projects directory", resolveInvocationPath)
      .option("--agent-profile <name>", "Coding agent profile for the read-only planning packet")
  ).action((name: string, idea: string, options: {
    workspace: string;
    path?: string;
    agentProfile?: string;
    json?: boolean;
  }) => runCliAction(
    "project.prepare",
    options,
    () => runProjectPrepareCommand({ ...options, name, idea }),
    renderProjectPrepareSuccess
  ));
  addJsonOption(
    project
    .command("list")
    .description("List projects")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("project.list", options, () => runProjectListCommand(options), renderProjectListSuccess)
  );
  addJsonOption(
    project
      .command("show")
      .description("Show project details")
      .argument("<project-id>", "Project id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((projectId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "project.show",
      options,
      () => runProjectShowCommand({ ...options, projectId }),
      renderProjectShowSuccess
    )
  );
  addJsonOption(
    project
      .command("import")
      .description("Create a project without prompts")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .requiredOption("--name <name>", "Project name")
      .requiredOption("--mission <mission>", "Project mission")
      .option("--goal <goal>", "Legacy alias for --outcome")
      .option("--outcome <outcome>", "Project outcome")
      .requiredOption("--milestone <milestone>", "Initial active milestone")
      .requiredOption("--next-action <action>", "Initial next action")
      .option("--classification <classification>", "Legacy alias for --responsibility")
      .option("--responsibility <responsibility>", "Responsibility: autonomous, agent, requires_review, blocked")
      .option("--status <status>", "Project status: active, paused, incubating, completed", "active")
      .option("--expected-artifact <artifact>", "Initial expected artifact")
  ).action((options: {
    workspace: string;
    name: string;
    mission: string;
    goal?: string;
    outcome?: string;
    milestone: string;
    nextAction: string;
    classification?: string;
    responsibility?: string;
    status: string;
    expectedArtifact?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "project.import",
      options,
      () => runProjectImportCommand(normalizeSemanticOptions(options) as Parameters<typeof runProjectImportCommand>[0]),
      renderProjectImportSuccess
    )
  );
  addJsonOption(
    project
      .command("update")
      .description("Update project fields")
      .argument("<project-id>", "Project id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--status <status>", "Status: active, paused, incubating, completed")
      .option("--mission <mission>", "Project mission")
      .option("--goal <goal>", "Legacy alias for --outcome")
      .option("--outcome <outcome>", "Project outcome")
  ).action((projectId: string, options: {
    workspace: string;
    status?: string;
    mission?: string;
    goal?: string;
    outcome?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "project.update",
      options,
      () => runProjectUpdateCommand({ ...normalizeOutcomeOption(options), projectId }),
      renderProjectUpdateSuccess
    )
  );
  addJsonOption(
    project
      .command("metadata")
      .description("Upsert deterministic project metadata")
      .argument("<project-id>", "Project id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--alias <alias>", "Project alias; repeat for multiple aliases", collectValues, undefined)
      .option("--repo-path <path>", "Target repository path", resolveInvocationPath)
      .option("--repository-url <url>", "Empty GitHub repository HTTPS or SSH URL")
      .option("--build-agent <agent>", "Approved scaffold agent: codex or claude-code")
      .option("--status-summary <summary>", "Project status summary")
      .option("--validation-command <command>", "Validation command; repeat for multiple commands", collectValues, undefined)
  ).action((projectId: string, options: {
    workspace: string;
    alias?: string[];
    repoPath?: string;
    repositoryUrl?: string;
    buildAgent?: string;
    statusSummary?: string;
    validationCommand?: string[];
    json?: boolean;
  }) =>
    runCliAction(
      "project.metadata",
      options,
      () => runProjectMetadataCommand({
        workspace: options.workspace,
        projectId,
        aliases: options.alias,
        repoPath: options.repoPath,
        repositoryUrl: options.repositoryUrl,
        buildAgent: options.buildAgent,
        statusSummary: options.statusSummary,
        validationCommands: options.validationCommand
      }),
      renderProjectMetadataSuccess
    )
  );
  addJsonOption(
    project
      .command("reply <projectId> <text>")
      .description("Interpret a reply (one Intelligence call) into project field updates and apply them")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--source <source>", "cli|dashboard", "cli")
  ).action((projectId: string, text: string, options: { workspace: string; source?: string; json?: boolean }) =>
    runCliAction(
      "project.reply",
      options,
      () => runProjectReplyCommand({ workspace: options.workspace, projectId, text, source: options.source as never }),
      renderProjectReplySuccess
    )
  );
  addJsonOption(
    project
      .command("setup-context")
      .description("Generate explicit Arcadia context files in a project repository, or every configured project with --all")
      .argument("[project-id]", "Project id, slug, name, or alias")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--repo <path>", "Repository path", resolveInvocationPath)
      .option("--all", "Update every active project with a configured repository path")
  ).action((projectId: string | undefined, options: {
    workspace?: string;
    repo?: string;
    all?: boolean;
    json?: boolean;
  }) => {
    if (options.all) {
      if (projectId || options.repo) {
        throw validationError("--all cannot be combined with a project identifier or --repo.");
      }
      return runCliAction(
        "project.setup-context-all",
        options,
        () => runProjectSetupContextAllCommand({ workspace: options.workspace }),
        renderProjectSetupContextAllSuccess
      );
    }
    return runCliAction(
      "project.setup-context",
      options,
      () => runProjectSetupContextCommand({
        workspace: options.workspace,
        projectId,
        repoPath: options.repo
      }),
      renderProjectSetupContextSuccess
    );
  });

  const inbox = program.command("inbox").description("Inbox commands");
  inbox
    .command("add")
    .description("Interactively add a manually classified inbox item")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
    .action((options: { workspace: string }) => runInboxAddCommand(options));
  addJsonOption(
    inbox
      .command("import")
      .description("Import a manually assigned Action without prompts")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .requiredOption("--title <title>", "Action title")
      .requiredOption("--input <text>", "Raw input text")
      .requiredOption("--queue <queue>", "Queue: inbox, work_queue, requires_review, blocked")
      .option("--classification <classification>", "Legacy alias for --responsibility")
      .option("--responsibility <responsibility>", "Responsibility: autonomous, agent, requires_review, blocked")
      .requiredOption("--next-action <action>", "Next action")
      .option("--project <project-id>", "Optional project id")
      .option("--milestone <milestone-id>", "Optional milestone id")
      .option("--expected-artifact <artifact>", "Optional expected artifact")
  ).action(
    (options: {
      workspace: string;
      title: string;
      input: string;
      queue: string;
      classification?: string;
      responsibility?: string;
      nextAction: string;
      project?: string;
      milestone?: string;
      expectedArtifact?: string;
      json?: boolean;
    }) => runCliAction(
      "inbox.import",
      options,
      () => runInboxImportCommand(normalizeResponsibilityOption(options, { required: true }) as never),
      renderInboxImportSuccess
    )
  );

  addJsonOption(
    program
      .command("queue")
      .description("Show grouped queues")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("queue", options, () => runQueueCommand(options), renderQueueSuccess)
  );

  addJsonOption(
    program
      .command("attention")
      .description("List immediate user-facing blockers and review actions")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("attention", options, () => runAttentionCommand(options), renderAttentionSuccess)
  );

  const advance = addJsonOption(
    program.command("advance")
      .description("Resolve the one governed Project transition")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--repo <path>", "Project repository", resolveInvocationPath, invocationRoot())
      .option("--session <id>", "Open the immutable packet for one launched Session")
  ).action((options: { workspace: string; repo: string; session?: string; json?: boolean }) =>
    runCliAction("advance", options, () => runAdvanceCommand(options), renderAdvanceSuccess)
  );
  const advanceQueue = addJsonOption(
    advance
      .command("queue")
      .description("Show ready Actions, active Runs, and every stop before dispatch")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) => {
    const resolved = reviewOptionsFromArgv(options);
    return runCliAction("advance.queue", resolved, () => runAdvanceQueueCommand(resolved), renderAdvanceQueueSuccess);
  });
  addJsonOption(
    advanceQueue
      .command("reorder")
      .description("Preview or atomically apply one approved Action queue move")
      .requiredOption("--move <project/action>", "Ordered Action key to move")
      .option("--top", "Move the Action to the top")
      .option("--before <project/action>", "Move before this Action")
      .option("--after <project/action>", "Move after this Action")
      .requiredOption("--request-id <id>", "Idempotency key for this reorder")
      .option("--revision <number>", "Expected queue revision for optimistic concurrency")
      .option("--apply", "Persist the previewed reorder")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: {
    workspace: string;
    move: string;
    top?: boolean;
    before?: string;
    after?: string;
    requestId: string;
    revision?: string;
    apply?: boolean;
    json?: boolean;
  }) => {
    const resolved = reviewOptionsFromArgv(options);
    return runCliAction(
      "advance.queue.reorder",
      resolved,
      () => runAdvanceQueueReorderCommand({
        ...resolved,
        revision: resolved.revision === undefined ? undefined : Number(resolved.revision)
      }),
      renderAdvanceQueueReorderSuccess
    );
  });
  addJsonOption(
    advanceQueue
      .command("make-next")
      .description("Preview or apply the governed Project pointer transition for one eligible queued Action")
      .requiredOption("--action <project/action>", "Explicitly ordered Action key")
      .requiredOption("--revision <number>", "Expected queue revision")
      .requiredOption("--request-id <id>", "Idempotency key for this pointer transition")
      .option("--preview <sha256>", "Exact preview fingerprint required with --apply")
      .option("--apply", "Apply the exact previewed Project and Plan pointer patch")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: {
    workspace: string;
    action: string;
    revision: string;
    requestId: string;
    preview?: string;
    apply?: boolean;
    json?: boolean;
  }) => {
    const resolved = reviewOptionsFromArgv(options);
    return runCliAction(
      "advance.queue.make-next",
      resolved,
      () => runAdvanceQueueMakeNextCommand({
        workspace: resolved.workspace,
        actionKey: resolved.action,
        revision: Number(resolved.revision),
        requestId: resolved.requestId,
        previewFingerprint: resolved.preview,
        apply: resolved.apply
      }),
      renderAdvanceQueueMakeNextSuccess
    );
  });
  addJsonOption(
    advanceQueue
      .command("arrange")
      .description("Preview or atomically replace the complete approved Action order")
      .requiredOption("--order <project/action...>", "Every active approved Action key in desired order")
      .requiredOption("--request-id <id>", "Idempotency key for this batch arrangement")
      .option("--revision <number>", "Expected queue revision for optimistic concurrency")
      .option("--apply", "Persist the previewed arrangement")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: {
    workspace: string;
    order: string[];
    requestId: string;
    revision?: string;
    apply?: boolean;
    json?: boolean;
  }) => {
    const resolved = reviewOptionsFromArgv(options);
    return runCliAction(
      "advance.queue.arrange",
      resolved,
      () => runAdvanceQueueArrangeCommand({
        ...resolved,
        revision: resolved.revision === undefined ? undefined : Number(resolved.revision)
      }),
      renderAdvanceQueueReorderSuccess
    );
  });
  addJsonOption(
    advanceQueue
      .command("undo")
      .description("Preview or atomically undo the current applied queue receipt")
      .requiredOption("--receipt <id>", "Applied queue receipt to undo")
      .requiredOption("--request-id <id>", "Idempotency key for this undo")
      .option("--revision <number>", "Expected queue revision for optimistic concurrency")
      .option("--apply", "Persist the previewed undo")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: {
    workspace: string;
    receipt: string;
    requestId: string;
    revision?: string;
    apply?: boolean;
    json?: boolean;
  }) => {
    const resolved = reviewOptionsFromArgv(options);
    return runCliAction(
      "advance.queue.undo",
      resolved,
      () => runAdvanceQueueUndoCommand({
        workspace: resolved.workspace,
        receiptId: resolved.receipt,
        requestId: resolved.requestId,
        revision: resolved.revision === undefined ? undefined : Number(resolved.revision),
        apply: resolved.apply
      }),
      renderAdvanceQueueReorderSuccess
    );
  });

  const session = program.command("session").description("Inspect thin coding-agent Session receipts");
  addJsonOption(
    session.command("show [id]")
      .description("Show one Session, process liveness, and exact reattach command")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((id: string | undefined, options: { workspace: string; json?: boolean }) =>
    runCliAction("session.show", options, () => runSessionShowCommand({ workspace: options.workspace, id }), renderSessionShowSuccess)
  );
  addJsonOption(
    session.command("title")
      .description("Format a chat title by the chat-title convention (docs/agent-guidance/chat-titles.md): 🚦 for the coordinator, a leading ↳ for a helper; reads no workspace")
      .requiredOption("--kind <kind>", `Session kind: ${SESSION_TITLE_KINDS.join(", ")}`)
      .requiredOption("--state <state>", `State: ${SESSION_TITLE_STATES.join(", ")}`)
      .option("--relation <relation>", `Reporting relationship: ${SESSION_TITLE_RELATIONS.join(", ")}`, "direct")
      .option("--workstream <label>", "Short workstream label shared with the coordinator")
      .option("--plan <slug>", "Active Plan slug, abbreviated when no workstream is given")
      .option("--action <id>", "Current Action id")
      .option("--detail <text>", "Role, task or specific need; repeatable, each joined with ' · '", (value: string, previous: string[]) => [...previous, value], [] as string[])
  ).action((options: { kind: string; state: string; relation: string; workstream?: string; plan?: string; action?: string; detail: string[]; json?: boolean }) =>
    runCliAction("session.title", options, () => runSessionTitleCommand(options), (response) => [response.data.title])
  );
  addJsonOption(
    session.command("preview-launch")
      .option("--recover-session <id>", "Preview explicit recovery of a terminal no-op candidate; transfers nothing")
      .description("Preview the next Session launch's automatic agent selection and bound identity; starts no process and mutates nothing")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--repo <path>", "Project repository", resolveInvocationPath, invocationRoot())
      .option("--request-id <id>", "Idempotent request id for this preview", randomUUID())
  ).action((options: { workspace: string; repo: string; requestId: string; recoverSession?: string; json?: boolean }) =>
    runCliAction(
      "session.previewLaunch",
      options,
      () => runSessionPreviewLaunchCommand({ workspace: options.workspace, repo: options.repo, requestId: options.requestId, recoverSessionId: options.recoverSession }),
      renderSessionPreviewLaunchSuccess
    )
  );
  addJsonOption(
    session.command("launch")
      .option("--recover-session <id>", "Recover the exact terminal no-op candidate under fresh explicit approval; optional --operator-launch separately grants exit preservation")
      .description("Launch the previewed Session on this host; the only operation that starts a coding-agent process from a preview")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--repo <path>", "Project repository", resolveInvocationPath, invocationRoot())
      .requiredOption("--request-id <id>", "The request id used to build the approved preview")
      .option("--preview-fingerprint <hash>", "The previewFingerprint from session preview-launch (the explicit operator grant)")
      .option(
        "--standing-policy",
        "Launch under the standing managed-production policy grant instead of an operator-approved fingerprint"
      )
      .option(
        "--operator-launch",
        "Also authorize this one Session's exit: validate, commit, push and (on accepted completion only) open a DRAFT pull request, once, within 24 hours (Decision 0096). Needs --preview-fingerprint, an interactive terminal and a typed confirmation; refused inside an Arcadia Session. Never merges."
      )
      .option(
        "--fixture-standing",
        "Like --operator-launch but with no confirmation, ONLY for a disposable fixture Project while Decision 0100 is answered for it (expires 2026-10-18; refused for Arcadia's own repository, any other Project and inside an Arcadia Session). Needs --preview-fingerprint and --agent-identity. Same exit authority; never merges."
      )
      .option("--agent-identity <name>", "With --fixture-standing: the invoking agent, recorded in the mint receipt")
      .addOption(new Option("--operator-launch-dashboard", "Set only by the dashboard's confirmed Launch").hideHelp())
      .option("--time-limit-minutes <n>", "Wall-clock limit for this Session in minutes (overrides policy and the 120-minute default); Arcadia ends the tmux session past it", (value: string) => {
        const minutes = Number(value);
        if (!Number.isFinite(minutes) || minutes <= 0) throw new Error("--time-limit-minutes must be a positive number.");
        return minutes;
      })
  ).action((options: { workspace: string; repo: string; requestId: string; recoverSession?: string; previewFingerprint?: string; standingPolicy?: boolean; operatorLaunch?: boolean; operatorLaunchDashboard?: boolean; fixtureStanding?: boolean; agentIdentity?: string; timeLimitMinutes?: number; json?: boolean }) =>
    runCliAction(
      "session.launch",
      options,
      () => {
        if (options.operatorLaunch && options.operatorLaunchDashboard) {
          throw validationError("--operator-launch and the dashboard's confirmation flag are mutually exclusive.", {});
        }
        if (options.fixtureStanding && (options.operatorLaunch || options.operatorLaunchDashboard)) {
          throw validationError("--fixture-standing cannot be combined with --operator-launch or the dashboard's confirmation flag.", {});
        }
        if (options.agentIdentity && !options.fixtureStanding) {
          throw validationError("--agent-identity applies only with --fixture-standing.", {});
        }
        if ((options.operatorLaunch || options.operatorLaunchDashboard || options.fixtureStanding) && !options.previewFingerprint) {
          throw validationError("An operator launch authorization needs the previewed --preview-fingerprint.", {});
        }
        let operatorLaunch: { source: OperatorLaunchSource; standing?: { agentIdentity: string } } | undefined;
        if (options.fixtureStanding) {
          // Verified in launchGuardedHostSession (Decision 0100); no terminal confirmation by design.
          operatorLaunch = { source: "fixture_standing", standing: { agentIdentity: options.agentIdentity ?? "" } };
        } else if (options.operatorLaunchDashboard) {
          refuseInsideArcadiaSession();
          operatorLaunch = { source: "dashboard" };
        } else if (options.operatorLaunch) {
          // The Action is named in the prompt, read only after the terminal is known to be interactive.
          operatorLaunch = {
            source: confirmOperatorLaunchAtTerminal({
              actionLabel: () => runSessionPreviewLaunchCommand({ workspace: options.workspace, repo: options.repo, requestId: options.requestId, recoverSessionId: options.recoverSession })
                .data.actionDocRef ?? "the previewed Action"
            })
          };
        }
        return runSessionLaunchCommand({
          workspace: options.workspace,
          repo: options.repo,
          requestId: options.requestId,
          previewFingerprint: options.previewFingerprint,
          recoverSessionId: options.recoverSession,
          standingPolicy: options.standingPolicy,
          timeLimitMinutes: options.timeLimitMinutes,
          ...(operatorLaunch ? { operatorLaunch } : {})
        });
      },
      renderSessionLaunchSuccess
    )
  );
  addJsonOption(
    session.command("preview-dispose-recovery")
      .description("Preview the append-only disposition of an explicit recovery successor that failed with no recorded provider start (Issue #1920); writes only the CLI activity entry")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--repo <path>", "Project repository", resolveInvocationPath, invocationRoot())
      .requiredOption("--original <id>", "The recovered original Session id")
      .requiredOption("--successor <id>", "The failed recovery successor Session id")
  ).action((options: { workspace: string; repo: string; original: string; successor: string; json?: boolean }) =>
    runCliAction("session.previewDisposeRecovery", options, () => runSessionPreviewDisposeRecoveryCommand(options), renderSessionPreviewDisposeRecoverySuccess)
  );
  addJsonOption(
    session.command("dispose-recovery")
      .description("Append the previewed disposition of a failed recovery successor with no recorded provider start; rewrites, releases and launches nothing")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--repo <path>", "Project repository", resolveInvocationPath, invocationRoot())
      .requiredOption("--original <id>", "The recovered original Session id")
      .requiredOption("--successor <id>", "The failed recovery successor Session id")
      .requiredOption("--fingerprint <sha256>", "The exact disposition fingerprint from session preview-dispose-recovery")
  ).action((options: { workspace: string; repo: string; original: string; successor: string; fingerprint: string; json?: boolean }) =>
    runCliAction("session.disposeRecovery", options, () => runSessionDisposeRecoveryCommand(options), renderSessionDisposeRecoverySuccess)
  );
  addJsonOption(
    session.command("retire-handoff <id>")
      .description("Retire an unpreserved incomplete_resumable handoff so the next tick dispatches its Action fresh (Issue #2490); preview unless --apply --preview; never touches the worktree")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .requiredOption("--request-id <id>", "Idempotency key for this retirement")
      .requiredOption("--reason <text>", "Why the candidate is unpreservable and retired")
      .option("--preview <sha256>", "Exact preview fingerprint required with --apply")
      .option("--apply", "Apply the exact previewed retirement")
      .addHelpText("after", `
Two-phase usage: preview first, then apply with the fingerprint it prints.
  arcadia session retire-handoff <id> --request-id <id> --reason "<why>"
  arcadia session retire-handoff <id> --request-id <id> --reason "<why>" --apply --preview <fingerprint>
Allowed only while Production is Off. The candidate worktree stays on disk, untouched.`)
  ).action((id: string, options: { workspace: string; requestId: string; reason: string; preview?: string; apply?: boolean; json?: boolean }) =>
    runCliAction("session.retireHandoff", options, () => runSessionRetireHandoffCommand({ ...options, session: id }), renderSessionRetireHandoffSuccess)
  );
  addJsonOption(
    session.command("reconcile <id>")
      .description("Reconcile a dead-but-unreconciled Session into a durable exit receipt and the resulting canonical next move")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--repo <path>", "Project repository", resolveInvocationPath, invocationRoot())
      .option("--request-id <id>", "Idempotent request id for this reconciliation", randomUUID())
  ).action((id: string, options: { workspace: string; repo: string; requestId: string; json?: boolean }) =>
    runCliAction(
      "session.reconcile",
      options,
      () => runSessionReconcileCommand({ workspace: options.workspace, repo: options.repo, session: id, requestId: options.requestId }),
      renderSessionReconcileSuccess
    )
  );

  const pr = program.command("pr").description("Independent pre-merge assessment of a candidate PR");
  addJsonOption(
    pr
      .command("assess-blast-radius")
      .description("Assess a candidate PR's blast radius against its base revision; escalate via a Decision or record a clean recommendation to proceed. Never merges.")
      .requiredOption("--project <slug>", "Project slug")
      .requiredOption("--plan <slug>", "Plan slug")
      .requiredOption("--action <id>", "Action id this candidate completes")
      .requiredOption("--base <ref>", "Base revision")
      .requiredOption("--candidate <sha>", "Candidate revision to assess")
      .option("--pull-request-url <url>", "The candidate's pull request URL, if one exists")
      .option("--repo <path>", "Project repository", resolveInvocationPath, invocationRoot())
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: {
    workspace: string; repo: string; project: string; plan: string; action: string; base: string; candidate: string; pullRequestUrl?: string; json?: boolean;
  }) =>
    runCliAction(
      "pr.assessBlastRadius",
      options,
      () => runAssessPrBlastRadiusCommand({
        workspace: options.workspace, repo: options.repo, project: options.project, plan: options.plan,
        action: options.action, base: options.base, candidate: options.candidate, pullRequestUrl: options.pullRequestUrl
      }),
      renderAssessPrBlastRadiusSuccess
    )
  );

  addJsonOption(
    pr
      .command("code-review")
      .description("Read CodeRabbit's advisory review of a PR's pushed head (waiting up to --timeout-min) and return its verdict: done, fix, or cap. Advisory only: a rate limit or missing review never blocks a merge; the independent review gate (docs/agent-guidance/pull-requests.md) governs. Reads only.")
      .argument("<pr>", "Pull request number")
      .option("--timeout-min <minutes>", "Give up waiting after this many minutes", "20")
      .option("--repo <path>", "Repository checkout the PR belongs to", resolveInvocationPath, invocationRoot())
  ).action((prNumber: string, options: { repo: string; timeoutMin: string; json?: boolean }) =>
    runCliAction("pr.codeReview", options, () => runPrCodeReviewCommand({ ...options, pr: prNumber }), renderPrCodeReviewSuccess)
  );
  addJsonOption(
    pr
      .command("decline-finding")
      .description("Reply to a CodeRabbit review thread with the reason a finding is wrong, and resolve it")
      .argument("<thread-id>", "Review thread id from `arcadia pr code-review`")
      .argument("<reason>", "Why the finding does not apply; posted on the thread")
      .option("--repo <path>", "Repository checkout the PR belongs to", resolveInvocationPath, invocationRoot())
  ).action((threadId: string, reason: string, options: { repo: string; json?: boolean }) =>
    runCliAction("pr.declineFinding", options, () => runPrDeclineFindingCommand({ repo: options.repo, threadId, reason }), renderPrDeclineFindingSuccess)
  );

  const decision = program.command("decision").description("Create and update checked-in Decision documents");
  addJsonOption(
    decision
      .command("new")
      .description("Write a new Decision document, validated before it is written")
      .argument("<slug>", "Kebab-case slug for the Decision")
      .requiredOption("--project <project>", "Project id or slug that owns this Decision")
      .requiredOption("--question <question>", "The question this Decision answers")
      .option("--gap-type <gap-type>", "missing-decision, missing-external-input, missing-definition, or missing-success-criteria")
      .option("--recommendation <recommendation>", "Recommended resolution")
      .option("--confidence <confidence>", "high, medium, or low")
      .option("--plan <plan>", "Plan slug this Decision is scoped to")
      .option("--action <action>", "Action reference this Decision is scoped to")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((slug: string, options: {
    workspace: string;
    project: string;
    question: string;
    gapType?: string;
    recommendation?: string;
    confidence?: string;
    plan?: string;
    action?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "decision.new",
      options,
      () => runDecisionNewCommand({
        workspace: options.workspace,
        project: options.project,
        slug,
        question: options.question,
        gapType: options.gapType as never,
        recommendation: options.recommendation,
        confidence: options.confidence as never,
        plan: options.plan,
        action: options.action
      }),
      renderDecisionNewSuccess
    )
  );
  addJsonOption(
    decision
      .command("approve")
      .description("Ratify a Decision: sets status, answer, and decided date, validated before it is written")
      .argument("<id>", "Decision numeric id, slug, or filename")
      .requiredOption("--project <project>", "Project id or slug that owns this Decision")
      .requiredOption("--answer <answer>", "What was actually decided")
      .option("--decided <YYYY-MM-DD>", "Date decided; defaults to today")
      .option("--status <status>", "open, approved, rejected, or deferred (default: approved; rejected with --superseded-by)")
      .option("--dry-run", "Report the consequence the answer would apply without writing anything")
      .option("--request-id <id>", "Idempotency key for the deferral's pointer transition")
      .option("--expect-status <status>", "Refuse, writing nothing, unless the Decision currently has this status")
      .option("--expect-updated <value>", "Refuse, writing nothing, unless the Decision's updated field equals this")
      .option("--expect-no-pointer-move", "Refuse, writing nothing, if a defer option's target is the current Action (it would move the active pointer)")
      .option("--expect-options <sha256>", "Refuse, writing nothing, unless sha256 of the Decision's question and options (label, consequence, effect, in order) equals this")
      .option("--superseded-by <id>", "Close as rejected, superseded by this Decision, instead of choosing one of its options; the answer explains why")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((id: string, options: {
    workspace: string;
    project: string;
    answer: string;
    supersededBy?: string;
    decided?: string;
    status?: string;
    dryRun?: boolean;
    requestId?: string;
    expectStatus?: string;
    expectUpdated?: string;
    expectOptions?: string;
    expectNoPointerMove?: boolean;
    json?: boolean;
  }) =>
    runCliAction(
      "decision.approve",
      options,
      () => runDecisionApproveCommand({
        workspace: options.workspace,
        project: options.project,
        id,
        answer: options.answer,
        decided: options.decided,
        status: options.status as never,
        dryRun: options.dryRun,
        requestId: options.requestId,
        expectStatus: options.expectStatus,
        expectUpdated: options.expectUpdated,
        expectOptions: options.expectOptions,
        expectNoPointerMove: options.expectNoPointerMove,
        supersededBy: options.supersededBy
      }),
      renderDecisionApproveSuccess
    )
  );
  addJsonOption(
    decision
      .command("reverse")
      .description("Reverse an applied Decision deferral: re-open the Decision, un-park its Action, and restore the pointer in one commit")
      .argument("<id>", "Decision numeric id, slug, or filename")
      .requiredOption("--project <project>", "Project id or slug that owns this Decision")
      .option("--receipt <receipt-id>", "Reverse this specific deferral receipt; defaults to the latest applied one")
      .option("--dry-run", "Report the reversal without writing anything")
      .option("--request-id <id>", "Idempotency key for the reversal transition; derived when omitted")
      .option("--keep-pointer", "Un-park the Action even if the governed pointer has moved past the deferral, leaving today's pointer untouched instead of restoring it")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((id: string, options: {
    workspace: string;
    project: string;
    receipt?: string;
    dryRun?: boolean;
    requestId?: string;
    keepPointer?: boolean;
    json?: boolean;
  }) =>
    runCliAction(
      "decision.reverse",
      options,
      () => runDecisionReverseCommand({
        workspace: options.workspace,
        project: options.project,
        id,
        receipt: options.receipt,
        dryRun: options.dryRun,
        requestId: options.requestId,
        keepPointer: options.keepPointer
      }),
      renderDecisionReverseSuccess
    )
  );
  addJsonOption(
    decision
      .command("validate")
      .description("Validate one existing Decision document without a full docs sync")
      .argument("<id>", "Decision numeric id, slug, or filename")
      .requiredOption("--project <project>", "Project id or slug that owns this Decision")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((id: string, options: { workspace: string; project: string; json?: boolean }) =>
    runCliAction(
      "decision.validate",
      options,
      () => runDecisionValidateCommand({ workspace: options.workspace, project: options.project, id }),
      renderDecisionValidateSuccess
    )
  );
  addJsonOption(
    decision
      .command("list")
      .description("List Decisions at a given status (default open) across one or every configured Project")
      .option("--project <project>", "Limit to one Project id or slug")
      .option("--status <status>", "open, approved, rejected, or deferred", "open")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; project?: string; status?: string; json?: boolean }) =>
    runCliAction(
      "decision.list",
      options,
      () => runDecisionListCommand({ workspace: options.workspace, project: options.project, status: options.status as never }),
      renderDecisionListSuccess
    )
  );

  const blog = program.command("blog").description("Blogging capability commands");
  addJsonOption(
    blog
      .command("sites")
      .description("List configured blog sites")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("blog.sites", options, () => runBlogSitesCommand(options), renderBlogSitesSuccess)
  );
  addJsonOption(
    blog
      .command("configure-site")
      .description("Configure a Blogging capability site for a project")
      .argument("<project>", "Project id, slug, or exact name")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .requiredOption("--stream <stream>", "Blog stream key")
      .requiredOption("--name <name>", "Blog site display name")
      .option("--site-url <url>", "Public site URL")
      .option("--content-repo-path <path>", "Optional content repository path")
      .option("--content-root <path>", "Optional content root inside the repository")
  ).action((project: string, options: {
    workspace: string;
    stream: string;
    name: string;
    siteUrl?: string;
    contentRepoPath?: string;
    contentRoot?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "blog.configure-site",
      options,
      () => runBlogConfigureSiteCommand({ ...options, project }),
      renderBlogConfigureSiteSuccess
    )
  );
  addJsonOption(
    blog
      .command("create-idea")
      .description("Create a local blog idea artifact")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .requiredOption("--site <site-id>", "Blog site id")
      .requiredOption("--title <title>", "Idea title")
      .requiredOption("--summary <summary>", "Idea summary")
      .option("--source <source>", "Idea source", "manual")
  ).action((options: {
    workspace: string;
    site: string;
    title: string;
    summary: string;
    source?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "blog.create-idea",
      options,
      () => runBlogCreateIdeaCommand({
        workspace: options.workspace,
        siteId: options.site,
        title: options.title,
        summary: options.summary,
        source: options.source
      }),
      renderBlogCreateIdeaSuccess
    )
  );
  addJsonOption(
    blog
      .command("prepare-schedule")
      .description("Prepare a local blog schedule artifact and review item")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .requiredOption("--site <site-id>", "Blog site id")
      .requiredOption("--week <yyyy-mm-dd>", "Week start date")
  ).action((options: { workspace: string; site: string; week: string; json?: boolean }) =>
    runCliAction(
      "blog.prepare-schedule",
      options,
      () => runBlogPrepareScheduleCommand({ workspace: options.workspace, siteId: options.site, week: options.week }),
      renderBlogPrepareScheduleSuccess
    )
  );
  addJsonOption(
    blog
      .command("draft-post")
      .description("Create a local draft scaffold from a blog idea")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .requiredOption("--idea <idea-id>", "Blog idea id")
  ).action((options: { workspace: string; idea: string; json?: boolean }) =>
    runCliAction(
      "blog.draft-post",
      options,
      () => runBlogDraftPostCommand({ workspace: options.workspace, ideaId: options.idea }),
      renderBlogDraftPostSuccess
    )
  );
  addJsonOption(
    blog
      .command("review")
      .description("List blog posts and schedules that need review")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("blog.review", options, () => runBlogReviewCommand(options), renderBlogReviewSuccess)
  );

  const rebuster = program.command("rebuster").description("Rebuster bridge capability commands");
  addJsonOption(
    rebuster
      .command("configure")
      .description("Configure the Rebuster bridge for an Arcadia project")
      .requiredOption("--project <id>", "Arcadia Project id, slug, or exact name")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--repo-path <path>", "Rebuster repository path", resolveInvocationPath)
      .option("--base-url <url>", "Rebuster API or app base URL")
      .option("--dashboard-url <url>", "Rebuster Studio dashboard URL")
  ).action((options: {
    workspace: string;
    project: string;
    repoPath?: string;
    baseUrl?: string;
    dashboardUrl?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "rebuster.configure",
      options,
      () => runRebusterConfigureCommand(options),
      renderRebusterConfigureSuccess
    )
  );
  addJsonOption(
    rebuster
      .command("status")
      .description("Show Rebuster bridge status")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("rebuster.status", options, () => runRebusterStatusCommand(options), renderRebusterStatusSuccess)
  );
  addJsonOption(
    rebuster
      .command("create-rebus")
      .description("Create a Rebuster rebus from a strict structured spec")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--spec <path>", "Strict structured Rebuster spec file")
      .option("--spec-text <text>", "Strict structured Rebuster spec text")
      .option("--force", "Allow eligible Rebuster record updates")
  ).action((options: { workspace: string; spec?: string; specText?: string; force?: boolean; json?: boolean }) =>
    runCliAction(
      "rebuster.create-rebus",
      options,
      () => runRebusterCreateRebusCommand(options),
      renderRebusterCreateRebusSuccess
    )
  );
  addJsonOption(
    rebuster
      .command("ingest-event")
      .description("Ingest a Rebuster event JSON payload")
      .argument("<json-file>", "Path to a Rebuster event JSON file")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((jsonFile: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "rebuster.ingest-event",
      options,
      () => runRebusterIngestEventCommand({ workspace: options.workspace, jsonFile }),
      renderRebusterIngestEventSuccess
    )
  );

  const dashboard = program.command("dashboard").description("Dashboard read model commands");
  addJsonOption(
    dashboard
      .command("snapshot")
      .description("Emit the read-only dashboard snapshot")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "dashboard.snapshot",
      options,
      () => runDashboardSnapshotCommand(options),
      renderDashboardSnapshotSuccess
    )
  );

  addJsonOption(
    dashboard
      .command("runs")
      .description("Emit the lean Runs-page read model: active Sessions and Runs, plus recent history on request")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--limit <n>", "Recent Runs to include (default 0: none)")
      .option("--sessions <n>", "Recent finished agent Sessions to include, with exit code, outcome and PR (default 0: none)")
  ).action((options: { workspace: string; limit?: string; sessions?: string; json?: boolean }) =>
    runCliAction("dashboard.runs", options, () => runDashboardRunsCommand(options), renderDashboardRunsSuccess)
  );

  const codex = program.command("codex").description("Codex Companion commands");
  addJsonOption(
    codex
      .command("list")
      .description("List observed Codex tasks and goals")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--source <source>", "Codex source: all, local-goals, cloud", "all")
      .option("--active-only", "Only show non-terminal tasks")
      .option("--no-sync", "Use the last Arcadia snapshot without observing Codex first")
  ).action((options: { workspace: string; source?: string; activeOnly?: boolean; sync?: boolean; json?: boolean }) =>
    runCliAction("codex.list", options, () => runCodexListCommand(options), renderCodexListSuccess)
  );
  addJsonOption(
    codex
      .command("sync")
      .description("Refresh observed Codex task and goal state")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--source <source>", "Codex source: all, local-goals, cloud", "all")
      .option("--active-only", "Only show non-terminal tasks")
  ).action((options: { workspace: string; source?: string; activeOnly?: boolean; json?: boolean }) =>
    runCliAction("codex.sync", options, () => runCodexSyncCommand(options), renderCodexListSuccess)
  );
  addJsonOption(
    codex
      .command("associate")
      .description("Associate an observed Codex task with an Arcadia project")
      .argument("<task-id>", "Arcadia Codex task id or Codex source id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .requiredOption("--project <project-id>", "Arcadia project id")
      .option("--milestone <milestone-id>", "Arcadia milestone id")
  ).action((taskId: string, options: { workspace: string; project: string; milestone?: string; json?: boolean }) =>
    runCliAction(
      "codex.associate",
      options,
      () => runCodexAssociateCommand({
        workspace: options.workspace,
        taskId,
        projectId: options.project,
        milestoneId: options.milestone
      }),
      renderCodexAssociateSuccess
    )
  );

  addJsonOption(
    program
      .command("runtime")
      .description("Whether every installed Arcadia launch agent runs under the pinned runtime")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) => runCliAction(
    "runtime",
    options,
    () => runRuntimeCommand(options),
    renderRuntimeSuccess
  ));

  const ingress = program.command("ingress").description("iCloud Drive file ingress commands");
  addJsonOption(
    ingress
      .command("list")
      .description("List files waiting in the iCloud Drive ingress folder")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--source <name>", "Ingress source folder", "iCloudIdeas")
      .option("--ingress-root <path>", "ArcadiaIngress root folder")
  ).action((options: {
    workspace: string;
    source?: string;
    ingressRoot?: string;
    json?: boolean;
  }) => runCliAction(
    "ingress.list",
    options,
    () => runIngressListCommand(options),
    (response) => response.data.files.map((file) => `${file.name} (${file.kind})`)
  ));
  addJsonOption(
    ingress
      .command("activity")
      .description("Show current and recent iCloud Drive ingress activity")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--source <name>", "Ingress source folder", "iCloudIdeas")
      .option("--ingress-root <path>", "ArcadiaIngress root folder")
      .option("--limit <count>", "Number of recent activity entries", "20")
  ).action((options: {
    workspace: string;
    source?: string;
    ingressRoot?: string;
    limit?: string;
    json?: boolean;
  }) => runCliAction(
    "ingress.activity",
    options,
    () => runIngressActivityCommand({ ...options, limit: Number(options.limit ?? 20) }),
    renderIngressActivitySuccess
  ));
  addJsonOption(
    ingress
      .command("describe")
      .description("Queue a description-driven Action for selected ingress files")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--source <name>", "Ingress source folder", "iCloudIdeas")
      .option("--ingress-root <path>", "ArcadiaIngress root folder")
      .requiredOption("--file <name>", "Ingress file name; repeat for multiple files", collectValues, [])
      .requiredOption("--description <text>", "What to do with the selected files")
  ).action((options: {
    workspace: string;
    source?: string;
    ingressRoot?: string;
    file?: string[];
    description: string;
    json?: boolean;
  }) => runCliAction(
    "ingress.describe",
    options,
    () => runIngressDescribeCommand({ ...options, files: options.file ?? [] }),
    (response) => [
      `Queued ingress Action for ${response.data.selectedFiles.length} file(s).`,
      `Request: ${response.data.requestFile}`
    ]
  ));
  addJsonOption(
    ingress
      .command("capture")
      .description("Copy local files into the iCloud ingress attachment convention and queue them")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--source <name>", "Ingress source folder", "iCloudIdeas")
      .option("--ingress-root <path>", "ArcadiaIngress root folder")
      .requiredOption("--file <path>", "Local file path; repeat for multiple files", collectValues, [])
      .option("--description <text>", "Optional instruction for the captured files")
      .option("--request-id <id>", "Idempotency key for this submitted capture")
  ).action((options: {
    workspace: string;
    source?: string;
    ingressRoot?: string;
    file?: string[];
    description?: string;
    requestId?: string;
    json?: boolean;
  }) => runCliAction(
    "ingress.capture",
    options,
    () => runIngressCaptureCommand({ ...options, files: options.file ?? [] }),
    (response) => [
      `Queued ingress capture for ${response.data.selectedFiles.length} file(s).`,
      `Request: ${response.data.requestFile}`
    ]
  ));
  addJsonOption(
    ingress
      .command("process")
      .description("Process iCloud Drive ingress request files")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--source <name>", "Ingress source folder", "iCloudIdeas")
      .option("--ingress-root <path>", "ArcadiaIngress root folder")
      .option("--stable-seconds <seconds>", "Minimum unchanged age before processing workflow files", "30")
      .option("--run-safe", "Immediately run deterministic safe steps")
      .option("--dry-run", "Report files that would be processed without changing files")
  ).action((options: {
    workspace: string;
    source?: string;
    ingressRoot?: string;
    stableSeconds?: string;
    runSafe?: boolean;
    dryRun?: boolean;
    json?: boolean;
  }) => runCliAction(
    "ingress.process",
    options,
    () => runIngressProcessCommand({ ...options, stableSeconds: Number(options.stableSeconds ?? 30) }),
    renderIngressProcessSuccess
  ));

  addJsonOption(
    ingress
      .command("recover")
      .description("Requeue files stranded in Processing by a pass that did not finish")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--source <name>", "Ingress source folder", "iCloudIdeas")
      .option("--ingress-root <path>", "ArcadiaIngress root folder")
      .option("--apply", "Actually requeue the files listed; without it nothing is changed")
  ).action((options: {
    workspace: string;
    source?: string;
    ingressRoot?: string;
    apply?: boolean;
    json?: boolean;
  }) => runCliAction(
    "ingress.recover",
    options,
    () => runIngressRecoverCommand(options),
    renderIngressRecoverSuccess
  ));

  const ingressService = ingress.command("service").description("Install and inspect periodic macOS ingress processing");
  const addIngressServiceOptions = (command: Command): Command => command
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
    .option("--source <name>", "Ingress source folder", "iCloudIdeas")
    .option("--ingress-root <path>", "ArcadiaIngress root folder")
    .option("--interval-seconds <seconds>", "Launch interval in seconds", "60")
    .option("--stable-seconds <seconds>", "Minimum unchanged age for workflow files", "30")
    .option("--run-safe", "Run deterministic Workflows marked safe automatically");
  const normalizeIngressServiceOptions = (options: {
    workspace: string;
    source?: string;
    ingressRoot?: string;
    intervalSeconds?: string;
    stableSeconds?: string;
    json?: boolean;
  }) => ({
    ...options,
    intervalSeconds: Number(options.intervalSeconds ?? 60),
    stableSeconds: Number(options.stableSeconds ?? 30),
    runSafe: true
  });
  addJsonOption(addIngressServiceOptions(
    ingressService.command("install").description("Install or update the periodic macOS ingress service")
  )).action((options) => runCliAction(
    "ingress.service.install",
    options,
    () => runIngressServiceInstallCommand(normalizeIngressServiceOptions(options)),
    renderIngressServiceStatusSuccess
  ));
  addJsonOption(addIngressServiceOptions(
    ingressService.command("status").description("Show whether the periodic ingress service is installed and loaded")
  )).action((options) => runCliAction(
    "ingress.service.status",
    options,
    () => runIngressServiceStatusCommand(normalizeIngressServiceOptions(options)),
    renderIngressServiceStatusSuccess
  ));
  addJsonOption(addIngressServiceOptions(
    ingressService.command("doctor").description("Check the service, iCloud access, Workflow, and publication dependencies")
  )).action((options) => runCliAction(
    "ingress.service.doctor",
    options,
    () => runIngressServiceDoctorCommand(normalizeIngressServiceOptions(options)),
    renderIngressServiceDoctorSuccess
  ));
  addJsonOption(addIngressServiceOptions(
    ingressService.command("run").description("Run one service health check and ingress pass")
  )).action((options) => runCliAction(
    "ingress.service.run",
    options,
    () => runIngressServiceTickCommand(normalizeIngressServiceOptions(options)),
    renderIngressServiceTickSuccess
  ));
  addJsonOption(addIngressServiceOptions(
    ingressService.command("uninstall").description("Unload and remove the periodic macOS ingress service")
  )).action((options) => runCliAction(
    "ingress.service.uninstall",
    options,
    () => runIngressServiceUninstallCommand(normalizeIngressServiceOptions(options)),
    renderIngressServiceStatusSuccess
  ));

  const workflow = program.command("workflow").description("Discover and run deterministic local workflows");
  addJsonOption(
    workflow
      .command("list")
      .description("List configured workflows")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("workflow.list", options, () => runWorkflowListCommand(options), renderWorkflowListSuccess)
  );
  addJsonOption(
    workflow
      .command("show")
      .description("Show one workflow definition")
      .argument("<workflow-id>", "Workflow id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((workflowId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction("workflow.show", options, () => runWorkflowShowCommand({ ...options, workflowId }), renderWorkflowShowSuccess)
  );
  addJsonOption(
    workflow
      .command("match")
      .description("Identify the enabled workflow matching a file")
      .argument("<input-file>", "Input file")
      .option("--source <name>", "Optional ingress source")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((inputPath: string, options: { workspace: string; source?: string; json?: boolean }) =>
    runCliAction("workflow.match", options, () => runWorkflowMatchCommand({ ...options, inputPath }), renderWorkflowMatchSuccess)
  );
  addJsonOption(
    workflow
      .command("validate")
      .description("Validate a configured workflow or definition file without running it")
      .argument("[workflow-id]", "Workflow id")
      .option("--file <path>", "Workflow definition JSON file")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((workflowId: string | undefined, options: { workspace: string; file?: string; json?: boolean }) =>
    runCliAction(
      "workflow.validate",
      options,
      () => runWorkflowValidateCommand({ ...options, workflowId, filePath: options.file }),
      renderWorkflowValidateSuccess
    )
  );
  addJsonOption(
    workflow
      .command("add")
      .description("Install a validated workflow definition in the workspace")
      .argument("<definition-file>", "Workflow definition JSON file")
      .option("--force", "Replace an existing workspace definition")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((filePath: string, options: { workspace: string; force?: boolean; json?: boolean }) =>
    runCliAction("workflow.add", options, () => runWorkflowAddCommand({ ...options, filePath }), renderWorkflowShowSuccess)
  );
  for (const enabled of [true, false]) {
    const commandName = enabled ? "enable" : "disable";
    addJsonOption(
      workflow
        .command(commandName)
        .description(`${enabled ? "Enable" : "Disable"} a workflow`)
        .argument("<workflow-id>", "Workflow id")
        .option("--workspace <path>", "Workspace path", defaultWorkspace())
    ).action((workflowId: string, options: { workspace: string; json?: boolean }) =>
      runCliAction(
        `workflow.${commandName}`,
        options,
        () => runWorkflowSetEnabledCommand({ ...options, workflowId, enabled }),
        renderWorkflowShowSuccess
      )
    );
  }
  addJsonOption(
    workflow
      .command("run")
      .description("Run a workflow against one input file")
      .argument("<workflow-id>", "Workflow id")
      .argument("<input-file>", "Input file")
      .option("--destination-root <path>", "Override the configured publication root")
      .option("--dry-run", "Validate and show the command and destination without writing files")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((workflowId: string, inputPath: string, options: {
    workspace: string;
    destinationRoot?: string;
    dryRun?: boolean;
    json?: boolean;
  }) => runCliAction(
    "workflow.run",
    options,
    () => runWorkflowRunCommand({ ...options, workflowId, inputPath }),
    renderWorkflowRunSuccess
  ));
  addJsonOption(
    workflow
      .command("runs")
      .description("List durable workflow Runs")
      .option("--workflow <workflow-id>", "Filter by workflow id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; workflow?: string; json?: boolean }) =>
    runCliAction(
      "workflow.runs",
      options,
      () => runWorkflowRunsCommand({ ...options, workflowId: options.workflow }),
      renderWorkflowRunsSuccess
    )
  );
  const workflowRun = workflow.command("run-info").description("Inspect workflow Run evidence");
  addJsonOption(
    workflowRun
      .command("show")
      .description("Show one workflow Run")
      .argument("<run-id>", "Run id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((runId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "workflow.run.show",
      options,
      () => runWorkflowRunShowCommand({ ...options, runId }),
      renderWorkflowRunSuccess
    )
  );

  const digest = program.command("digest").description("Narrative Project digest commands");
  addJsonOption(
    digest
      .command("compose")
      .description("Compose one Project digest for an explicit activity window")
      .requiredOption("--project <project>", "Project id or slug")
      .requiredOption("--period <period>", "Window label: day, week, or month")
      .requiredOption("--from <instant>", "Inclusive ISO-8601 window start")
      .requiredOption("--to <instant>", "Exclusive ISO-8601 window end")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: {
    workspace: string;
    project: string;
    period: string;
    from: string;
    to: string;
    json?: boolean;
  }) => runCliAction("digest.compose", options, () => runDigestComposeCommand(options), renderDigestComposeSuccess));
  addJsonOption(
    digest
      .command("export")
      .description("Export one composed narrative digest Artifact into the Obsidian vault")
      .argument("<digest-id>", "Narrative digest id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((digestId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction("digest.export", options, () => runDigestExportCommand({ ...options, digestId }), renderDigestExportSuccess)
  );
  addJsonOption(
    digest
      .command("run")
      .description("Compose, export, and queue delivery of every due Project and portfolio digest")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("digest.run", options, () => runDigestRunCommand(options), renderDigestRunSuccess)
  );
  addJsonOption(
    digest
      .command("preview")
      .description("Print a digest for a window without storing it: progress by goal, what needs you, where activity happened")
      .option("--project <project>", "Project id or slug (default: the portfolio roll-up)")
      .option("--period <period>", "day, week, or month (default day: the last completed local day)", "day")
      .option("--from <instant>", "Inclusive ISO-8601 window start (with --to)")
      .option("--to <instant>", "Exclusive ISO-8601 window end (with --from)")
      .option("--ai", "Ask the local model for the headline (submits one Intelligence job; stores no digest)")
      .option("--detail", "Also print every recorded fact behind the page")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: {
    workspace: string;
    project?: string;
    period?: string;
    from?: string;
    to?: string;
    ai?: boolean;
    detail?: boolean;
    json?: boolean;
  }) => runCliAction("digest.preview", options, () => runDigestPreviewCommand(options), renderDigestPreviewSuccess));
  addJsonOption(
    digest
      .command("show")
      .description("Print one stored digest as delivered")
      .argument("<digest-id>", "Narrative digest id")
      .option("--detail", "Also print every recorded fact behind the page")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((digestId: string, options: { workspace: string; detail?: boolean; json?: boolean }) =>
    runCliAction("digest.show", options, () => runDigestShowCommand({ ...options, digestId }), renderDigestShowSuccess)
  );
  addJsonOption(
    digest
      .command("mark-posted")
      .description("Record that a composed digest reached its delivery surface")
      .argument("<digest-id>", "Narrative digest id")
      .requiredOption("--message-id <id>", "Delivery surface message id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((digestId: string, options: { workspace: string; messageId: string; json?: boolean }) =>
    runCliAction(
      "digest.mark-posted",
      options,
      () => runDigestMarkPostedCommand({ ...options, digestId }),
      renderDigestMarkPostedSuccess
    )
  );

  const artifact = program.command("artifact").description("Artifact commands");
  addJsonOption(
    artifact
      .command("create")
      .description("Create an artifact, optionally linked to a project and/or Action")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .requiredOption("--title <title>", "Artifact title")
      .requiredOption("--type <type>", "Artifact type")
      .option("--status <status>", "Status: planned, drafted, ready, published", "planned")
      .option("--path <path>", "Artifact path")
      .option("--project <project-id>", "Project id to link")
      .option("--work-item <work-item-id>", "Action id to link")
  ).action((options: {
    workspace: string;
    title: string;
    type: string;
    status?: string;
    path?: string;
    project?: string;
    workItem?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "artifact.create",
      options,
      () => runArtifactCreateCommand({
        workspace: options.workspace,
        projectId: options.project,
        workItemId: options.workItem,
        title: options.title,
        artifactType: options.type,
        status: options.status,
        path: options.path
      }),
      renderArtifactCreateSuccess
    )
  );
  addJsonOption(
    artifact
      .command("list")
      .description("List artifacts")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("artifact.list", options, () => runArtifactListCommand(options), renderArtifactListSuccess)
  );
  addJsonOption(
    artifact
      .command("update")
      .description("Update artifact status or path")
      .argument("<artifact-id>", "Artifact id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--status <status>", "Status: planned, drafted, ready, published")
      .option("--path <path>", "Artifact path")
  ).action((artifactId: string, options: { workspace: string; status?: string; path?: string; json?: boolean }) =>
    runCliAction(
      "artifact.update",
      options,
      () => runArtifactUpdateCommand({ ...options, artifactId }),
      renderArtifactUpdateSuccess
    )
  );
  addJsonOption(
    artifact
      .command("validate-planning")
      .description("Validate a Codex planning artifact against its originating packet")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .requiredOption("--packet <path>", "Originating Codex planning packet path")
      .requiredOption("--artifact <path>", "Codex-produced planning artifact path")
  ).action((options: { workspace: string; packet: string; artifact: string; json?: boolean }) =>
    runCliAction(
      "artifact.validate-planning",
      options,
      () => runArtifactValidatePlanningCommand({
        workspace: options.workspace,
        packetPath: options.packet,
        artifactPath: options.artifact
      }),
      renderArtifactValidatePlanningSuccess
    )
  );

  const work = program.command("work").description("Action commands");
  addJsonOption(
    work.command("reservations")
      .description("Read every unexpired handoff reservation without recovery or custody changes")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace?: string; json?: boolean }) =>
    runCliAction("work.reservations", options, () => runWorkReservationsCommand(options), renderWorkReservationsSuccess)
  );
  addJsonOption(
    work
      .command("monitor")
      .description("Read-only scan of Project working copies, branches, and pull-request preservation state")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--no-pull-requests", "Use local Git evidence only; do not query GitHub")
  ).action((options: { workspace: string; pullRequests?: boolean; json?: boolean }) =>
    runCliAction(
      "work.monitor",
      options,
      () => runWorkMonitorCommand({
        workspace: options.workspace,
        includePullRequests: options.pullRequests
      }),
      renderWorkMonitorSuccess
    )
  );
  addJsonOption(
    work
      .command("merge-check")
      .description("Read-only: refuse (exit 1) while an unheld START card waits on the pinned origin/main, or the window is unreadable; run immediately before any merge to main")
      .option("--repo <path>", "Repository containing the target branch (defaults to the current directory)", (value: string) => path.resolve(value))
      .option("--pr <number>", "The PR about to merge; an operator override receipt naming it and a waiting card passes that card")
      .option("--own-card <id>", "A card that belongs to the merge being run (repeatable); it never freezes it", (value: string, previous: string[] = []) => [...previous, value])
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; repo?: string; pr?: string; ownCard?: string[]; json?: boolean }) =>
    runCliAction(
      "work.merge-check",
      options,
      () => {
        const response = runWorkMergeCheckCommand({ workspace: options.workspace, repositoryPath: options.repo ? path.resolve(options.repo) : undefined, pr: options.pr === undefined ? undefined : Number(options.pr), ownCardIds: options.ownCard });
        if (response.data.refused) process.exitCode = 1;
        return response;
      },
      renderWorkMergeCheckSuccess
    )
  );
  addJsonOption(
    work
      .command("merge-override")
      .description("Record the operator's explicit override letting one PR merge past one waiting START card; merges nothing, 30-minute receipt")
      .requiredOption("--card <id>", "The waiting START card the override names")
      .requiredOption("--pr <number>", "The one PR the override lets through")
      .requiredOption("--reason <text>", "Why the operator allows it")
      .requiredOption("--evidence <ref>", "An https URL or repository-relative path showing the operator's yes")
      .requiredOption("--authorized-by <text>", "Where the operator said yes")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; card: string; pr: string; reason: string; evidence: string; authorizedBy: string; json?: boolean }) =>
    runCliAction(
      "work.merge-override",
      options,
      () => runWorkMergeOverrideCommand({ workspace: options.workspace, card: options.card, pr: Number(options.pr), reason: options.reason, evidence: options.evidence, authorizedBy: options.authorizedBy }),
      renderWorkMergeOverrideSuccess
    )
  );
  addJsonOption(
    work
      .command("prs")
      .description("List outstanding GitHub pull requests across Project repositories")
      .option("--lightweight", "List PRs and CI without per-PR bodies, files or briefing")
      .option("--repositories-only", "Resolve configured GitHub origins locally without GitHub reads")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; lightweight?: boolean; repositoriesOnly?: boolean; json?: boolean }) =>
    runCliAction(
      "work.pull-requests",
      options,
      () => runWorkPullRequestsCommand(options),
      renderWorkPullRequestsSuccess
    )
  );
  addJsonOption(
    work
      .command("list")
      .description("List Actions")
      .option("--archived", "List archived Actions instead of live ones")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("work.list", options, () => runWorkListCommand(options), renderWorkListSuccess)
  );
  addJsonOption(
    work
      .command("update")
      .description("Update an existing Action")
      .argument("<work-id>", "Action id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--queue <queue>", "Queue: inbox, work_queue, requires_review, blocked")
      .option("--classification <classification>", "Legacy alias for --responsibility")
      .option("--responsibility <responsibility>", "Responsibility: autonomous, agent, requires_review, blocked")
      .option("--next-action <action>", "Next action")
      .option("--status <status>", "Status: open, in_progress, done, blocked")
      .option("--effort <size>", "Coarse time cost: quick|short|session|project, or none to clear")
      .option("--expected-artifact <artifact>", "Expected artifact, or none to clear")
      .option(
        "--clarification-status <status>",
        "Clarify-step state: unclarified|clarified|question_open, or none to clear"
      )
      .option(
        "--gap-type <type>",
        "What blocks clarification: missing-decision|missing-external-input|missing-definition|missing-success-criteria, or none to clear"
      )
      .option("--question <question>", "The one question whose answer unblocks this Action, or none to clear")
      .option("--confidence <level>", "Trust in the clarification: high|medium|low, or none to clear")
      .option("--source <source>", "What justified the clarification (an Action detail, a linked doc), or none to clear")
      .option("--parent <work-id>", "Re-parent under another Action, or none to promote to top level")
  ).action((workId: string, options: {
    workspace: string;
    queue?: string;
    classification?: string;
    responsibility?: string;
    nextAction?: string;
    status?: string;
    effort?: string;
    expectedArtifact?: string;
    clarificationStatus?: string;
    gapType?: string;
    question?: string;
    confidence?: string;
    source?: string;
    parent?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "work.update",
      options,
      () => runWorkUpdateCommand({
        ...normalizeResponsibilityOption(options),
        workId,
        effort: parseEffortOption(options.effort),
        expectedArtifact: parseClearableOption(options.expectedArtifact),
        clarificationStatus: parseClearableOption(options.clarificationStatus),
        gapType: parseClearableOption(options.gapType),
        openQuestion: parseClearableOption(options.question),
        confidence: parseClearableOption(options.confidence),
        clarificationSource: parseClearableOption(options.source),
        parentWorkItemId: parseClearableOption(options.parent)
      }),
      renderWorkUpdateSuccess
    )
  );
  addJsonOption(
    work
      .command("add-subtask")
      .description("Create a child Action under an existing one")
      .argument("<parent-id>", "Parent Action id")
      .requiredOption("--title <title>", "Subtask title")
      .option("--next-action <action>", "Concrete next action; defaults to the title, left unclarified")
      .option("--queue <queue>", "Queue: inbox, work_queue, requires_review, blocked")
      .option("--responsibility <responsibility>", "Responsibility: autonomous, agent, requires_review, blocked")
      .option("--expected-artifact <artifact>", "Optional expected artifact")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((parentId: string, options: {
    workspace: string;
    title: string;
    nextAction?: string;
    queue?: string;
    responsibility?: string;
    expectedArtifact?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "work.add-subtask",
      options,
      () => runWorkAddSubtaskCommand({
        workspace: options.workspace,
        parentId,
        title: options.title,
        nextAction: options.nextAction,
        queue: options.queue,
        classification: options.responsibility,
        expectedArtifact: options.expectedArtifact
      }),
      renderWorkAddSubtaskSuccess
    )
  );
  addJsonOption(
    work
      .command("show-question")
      .description("Full context for one Action's blocking question, and what it stands in front of on the Path")
      .argument("<work-id>", "Action id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((workId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "work.show-question",
      options,
      () => runWorkShowQuestionCommand({ ...options, workId }),
      renderWorkShowQuestionSuccess
    )
  );
  addJsonOption(
    work
      .command("resolve-question")
      .description("Answer an Action's blocking question, opening its Decision first if one was never opened")
      .argument("<work-id>", "Action id")
      .requiredOption("--answer <answer>", "The answer to record")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((workId: string, options: { workspace: string; answer: string; json?: boolean }) =>
    runCliAction(
      "work.resolve-question",
      options,
      () => runWorkResolveQuestionCommand({ ...options, workId }),
      renderWorkResolveQuestionSuccess
    )
  );
  addJsonOption(
    work
      .command("done")
      .description("Mark an Action complete")
      .argument("<work-id>", "Action id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((workId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction("work.done", options, () => runWorkDoneCommand({ ...options, workId }), renderWorkDoneSuccess)
  );
  addJsonOption(
    work
      .command("archive")
      .description("Take an Action off every working surface without claiming it was finished")
      .argument("<work-id>", "Action id")
      .requiredOption("--reason <text>", "Why it is being archived")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((workId: string, options: { workspace: string; reason: string; json?: boolean }) =>
    runCliAction(
      "work.archive",
      options,
      () => runWorkArchiveCommand({ ...options, workId }),
      renderWorkArchiveSuccess
    )
  );
  addJsonOption(
    work
      .command("unarchive")
      .description("Return an archived Action to its queue")
      .argument("<work-id>", "Action id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((workId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "work.unarchive",
      options,
      () => runWorkUnarchiveCommand({ ...options, workId }),
      renderWorkUnarchiveSuccess
    )
  );
  addJsonOption(
    work
      .command("plan")
      .description("Create a workflow plan; coding-agent planning Actions also get an approval Decision")
      .argument("<work-id>", "Action id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--agent-profile <name>", "Coding agent profile for the planning packet")
  ).action((workId: string, options: { workspace: string; agentProfile?: string; json?: boolean }) =>
    runCliAction("work.plan", options, () => runWorkPlanCommand({ ...options, workId }), renderWorkPlanSuccess)
  );
  addJsonOption(
    work
      .command("seed-zero-prompt-rehearsal-packets")
      .description(
        "Give the Zero Prompt Rehearsal fixture Project's two Actions a real build packet each, with no Codex planning pass"
      )
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "work.seed-zero-prompt-rehearsal-packets",
      options,
      () => runWorkSeedZeroPromptRehearsalPacketsCommand(options),
      renderWorkSeedZeroPromptRehearsalPacketsSuccess
    )
  );
  addJsonOption(
    work
      .command("run")
      .description("Run safe deterministic steps for an Action")
      .argument("<work-id>", "Action id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--plan <plan-id>", "Optional execution plan id")
      .option("--allow-codex-planning", "Allow approved Codex planning steps to run")
      .option("--allow-codex-build", "Allow approved Codex build steps to run")
      .option("--agent-profile <name>", "Coding agent profile name")
  ).action((workId: string, options: {
    workspace: string;
    plan?: string;
    allowCodexPlanning?: boolean;
    allowCodexBuild?: boolean;
    agentProfile?: string;
    json?: boolean;
  }) =>
    runCliAction("work.run", options, () => runWorkRunCommand({ ...options, workId }), renderWorkRunSuccess)
  );

  const run = program.command("run").description("Run commands");
  addJsonOption(run.command("consume-one")
    .description("Consume one named approved Ask-linked fixture Run with Production Off")
    .requiredOption("--run-id <id>", "Exact Run id; no fallback")
    .requiredOption("--ask-id <id>", "Original Ask id")
    .requiredOption("--source-head <sha>", "Pinned source HEAD")
    .option("--fixture-script <path>", "Scripted external .mjs fixture executor; no live provider")
    .option("--admission-evidence <path>", "Exact-scope Decision 0128 evidence pinned by the independent witness")
    .option("--admission-ledger <path>", "Existing durable goal history; never initialized or reset")
    .option("--admission-witness <path>", "Existing independent protected approval/freshness witness")
    .option("--workspace <path>", "Experiment workspace path", defaultWorkspace())
  ).action((options: { workspace: string; runId: string; askId: string; sourceHead: string; fixtureScript?: string; json?: boolean }) =>
    runCliAction("run.consume-one", options, () => runRunConsumeCommand(options), (result) => [JSON.stringify(result.data)])
  );
  addJsonOption(
    run
      .command("list")
      .description("List recent runs")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--limit <n>", "Maximum number of runs to return", "10")
  ).action((options: { workspace: string; limit?: string; json?: boolean }) =>
    runCliAction("run.list", options, () => runRunListCommand(options), renderRunListSuccess)
  );
  addJsonOption(
    run
      .command("show")
      .description("Show a run audit trail")
      .argument("<run-id>", "Run id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((runId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction("run.show", options, () => runRunShowCommand({ ...options, runId }), renderRunShowSuccess)
  );
  addJsonOption(
    run
      .command("retry")
      .description("Request an immutable retry Decision for a failed planning Run")
      .argument("<run-id>", "Run id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((runId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction("run.retry", options, () => runRunRetryCommand({ ...options, runId }), renderRunRetrySuccess)
  );

  const log = program.command("log").description("Mission log commands");
  log
    .command("create")
    .description("Interactively create a mission log")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
    .action((options: { workspace: string }) => runLogCreateCommand(options));

  const milestone = program.command("milestone").description("Milestone commands");
  addJsonOption(
    milestone
      .command("list")
      .description("List milestones")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--status <status>", "Optional status filter: active, paused, completed")
      .option("--limit <n>", "Maximum number of milestones to return", "10")
  ).action((options: { workspace: string; status?: string; limit?: string; json?: boolean }) =>
    runCliAction("milestone.list", options, () => runMilestoneListCommand(options), renderMilestoneListSuccess)
  );
  addJsonOption(
    milestone
      .command("create")
      .description("Create a milestone for a project")
      .argument("<project-id>", "Project id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .requiredOption("--title <title>", "Milestone title")
  ).action((projectId: string, options: { workspace: string; title: string; json?: boolean }) =>
    runCliAction(
      "milestone.create",
      options,
      () => runMilestoneCreateCommand({ ...options, projectId }),
      renderMilestoneCreateSuccess
    )
  );
  addJsonOption(
    milestone
      .command("complete")
      .description("Mark a milestone complete")
      .argument("<milestone-id>", "Milestone id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((milestoneId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "milestone.complete",
      options,
      () => runMilestoneCompleteCommand({ ...options, milestoneId }),
      renderMilestoneCompleteSuccess
    )
  );

  const report = program.command("report").description("Report commands");
  addJsonOption(
    report
    .command("status")
    .description("Write reports/status.md")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("report.status", options, () => runReportStatusCommand(options), renderReportStatusSuccess)
  );
  registerDraftReportCommands(report);

  const memory = program.command("memory").description("Persist accepted Arcadia memory projections");
  addJsonOption(
    memory
      .command("sync")
      .description("Create or repair accepted planning Artifact Records in the configured Obsidian vault")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--dry-run", "Report changes without modifying the vault")
  ).action((options: { workspace: string; dryRun?: boolean; json?: boolean }) =>
    runCliAction("memory.sync", options, () => runMemorySyncCommand(options), renderMemorySyncSuccess)
  );
  const memorySystem = memory.command("system").description("Project the Arcadia living-system presentation");
  addJsonOption(
    memorySystem
      .command("sync")
      .description("Preview or apply deterministic Project maps and Action timelines")
      .option("--project <project>", "Project slug")
      .option("--all", "Sync every active Project independently")
      .option("--apply", "Write the previewed changes to the configured Obsidian vault")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; project?: string; all?: boolean; apply?: boolean; json?: boolean }) =>
    runCliAction(
      "memory.system.sync",
      options,
      () => runLivingSystemSyncCommand(options),
      renderLivingSystemSyncSuccess
    )
  );

  const review = program
    .command("review")
    .description("List and decide Requires Review items")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
    .option("--json", "Emit machine-readable JSON output")
    .action((options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "review",
      reviewOptionsFromArgv(options),
      () => runReviewRequiredCommand({ workspace: reviewOptionsFromArgv(options).workspace }),
      renderReviewRequiredSuccess
    )
  );
  addJsonOption(
    review
      .command("open")
      .description("Open a clarification Decision holding one question about an Action")
      .argument("<work-id>", "Action id")
      .requiredOption("--question <question>", "The single question whose answer unblocks the Action")
      .option(
        "--gap-type <type>",
        "Why it is blocked: missing-decision|missing-external-input|missing-definition|missing-success-criteria"
      )
      .option("--recommendation <text>", "Optional recommendation to accompany the question")
      .option("--confidence <level>", "Confidence in the Action so far: high|medium|low")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((workId: string, options: {
    workspace: string;
    question: string;
    gapType?: string;
    recommendation?: string;
    confidence?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "review.open",
      reviewOptionsFromArgv(options),
      () => runReviewOpenCommand({
        ...reviewOptionsFromArgv(options),
        workId,
        question: options.question,
        gapType: options.gapType,
        recommendation: options.recommendation,
        confidence: options.confidence
      }),
      renderReviewOpenSuccess
    )
  );
  addJsonOption(
    review
      .command("show")
      .description("Show detailed Requires Review context")
      .argument("<id>", "Requires Review item id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((id: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "review.show",
      reviewOptionsFromArgv(options),
      () => runReviewShowCommand({ ...reviewOptionsFromArgv(options), id }),
      renderReviewShowSuccess
    )
  );
  addJsonOption(
    review
      .command("reassess")
      .description("Recheck a plan question against the Project's current governed state")
      .argument("<id>", "Requires Review Decision id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((id: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "review.reassess",
      reviewOptionsFromArgv(options),
      () => runReviewReassessCommand({ ...reviewOptionsFromArgv(options), id }),
      renderReviewReassessSuccess
    )
  );
  addJsonOption(
    review
      .command("flag-agent")
      .description("Park a plan question for later coding-agent review without starting a Run")
      .argument("<id>", "Requires Review Decision id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((id: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "review.flag-agent",
      reviewOptionsFromArgv(options),
      () => runReviewFlagAgentCommand({ ...reviewOptionsFromArgv(options), id }),
      renderReviewFlagAgentSuccess
    )
  );
  addJsonOption(
    review
      .command("approve")
      .description("Approve a Requires Review item and continue the intended Arcadia workflow")
      .argument("<id>", "Requires Review item id")
      .option("--execute", "Execute the approved review item with an agent executor")
      .option("--no-execute", "Approve without executor execution and leave an execution review item")
      .option("--executor <name>", "Executor adapter to use when execution runs", "codex")
      .option("--answer <text>", "Answer to a clarification Decision (required for those; no executor runs)")
      .option("--clarify", "After a clarification answer is recorded, run `clarify --work <id> --apply` once")
      .option(
        "--fixture-standing",
        "Agent path (Decision 0119, expires 2026-10-18): approve ONLY a build-packet Decision of a registered disposable fixture Project, with no execution and no follow-up Decision. Verifies Decision 0119 on GitHub main; refused for Arcadia's own repository, any other Project, planning runs and inside an Arcadia Session. Needs --agent-identity."
      )
      .option("--agent-identity <name>", "With --fixture-standing: the invoking agent, recorded in the approval receipt")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((id: string, options: { workspace: string; execute?: boolean; executor?: string; answer?: string; clarify?: boolean; fixtureStanding?: boolean; agentIdentity?: string; json?: boolean }) =>
    runCliAction(
      "review.approve",
      reviewOptionsFromArgv(options),
      () => {
        if (options.agentIdentity && !options.fixtureStanding) {
          throw validationError("--agent-identity applies only with --fixture-standing.", {});
        }
        if (options.fixtureStanding && options.clarify) {
          throw validationError("--fixture-standing cannot be combined with --clarify.", {});
        }
        return runReviewApproveWithClarify({ ...reviewOptionsFromArgv(options), id, execute: options.execute, executor: options.executor, answer: options.answer, clarify: options.clarify, fixtureStanding: options.fixtureStanding, agentIdentity: options.agentIdentity });
      },
      renderReviewApproveWithClarifySuccess
    )
  );
  addJsonOption(
    review
      .command("reject")
      .description("Reject a Requires Review item without executing it")
      .argument("<id>", "Requires Review item id")
      .option("--feedback <text>", "Required feedback when sending a prepared plan back for refinement")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((id: string, options: { workspace: string; feedback?: string; json?: boolean }) =>
    runCliAction(
      "review.reject",
      reviewOptionsFromArgv(options),
      () => runReviewRejectCommand({ ...reviewOptionsFromArgv(options), id, feedback: options.feedback }),
      renderReviewDecisionSuccess
    )
  );
  addJsonOption(
    review
      .command("defer")
      .description("Keep a Requires Review item open for future review")
      .argument("<id>", "Requires Review item id")
      .option("--trigger <text>", "Trigger condition that will bring this Decision back for review")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((id: string, options: { workspace: string; trigger?: string; json?: boolean }) =>
    runCliAction(
      "review.defer",
      reviewOptionsFromArgv(options),
      () => runReviewDeferCommand({ ...reviewOptionsFromArgv(options), id, trigger: options.trigger }),
      renderReviewDecisionSuccess
    )
  );
  addJsonOption(
    review
      .command("resolve-reply")
      .description("Resolve a Requires Review item from a short reply")
      .argument("<reply>", "Reply text, such as 'R45 A' or 'approve'")
      .option("--id <id>", "Requires Review item id when the reply came from a known message")
      .option("--actor <id>", "Caller-asserted, untrusted provenance id for the sender (for example a Discord author id, max 128 chars); recorded in the capture envelope only")
      .option("--clarify", "After a clarification answer is recorded, run `clarify --work <id> --apply` once")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((reply: string, options: { id?: string; actor?: string; clarify?: boolean; workspace: string; json?: boolean }) =>
    runCliAction(
      "review.resolve-reply",
      reviewOptionsFromArgv(options),
      () => runReviewResolveReplyWithClarify({ ...reviewOptionsFromArgv(options), id: options.id, actor: options.actor, clarify: options.clarify, reply }),
      renderReviewResolveReplyWithClarifySuccess
    )
  );
  addJsonOption(
    review
      .command("answer")
      .description("Record the operator's lettered choice (A, B, C...) on a Decision; relay the letter the operator chose, never pick one")
      .argument("<id>", "Requires Review item id or slug")
      .argument("<letter>", "The choice letter the operator picked")
      .option("--actor <id>", "Caller-asserted, untrusted provenance id for the sender (max 128 chars); recorded in the capture envelope only")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((id: string, letter: string, options: { actor?: string; workspace: string; json?: boolean }) =>
    runCliAction(
      "review.answer",
      reviewOptionsFromArgv(options),
      () => runReviewAnswerCommand({ ...reviewOptionsFromArgv(options), id, letter, actor: options.actor }),
      renderReviewResolveReplyWithClarifySuccess
    )
  );
  addJsonOption(
    review
      .command("weekly")
      .description("Write a deterministic progress review, for one Project or the whole workspace")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--since <YYYY-MM-DD>", "Inclusive review start date")
      .option("--until <YYYY-MM-DD>", "Inclusive review end date")
      .option("--project <project>", "Only review one Project, by id or slug")
  ).action((options: { workspace: string; since?: string; until?: string; project?: string; json?: boolean }) =>
    runCliAction(
      "review.weekly",
      reviewOptionsFromArgv(options),
      () => runReviewWeeklyCommand({ ...options, ...reviewOptionsFromArgv(options) }),
      renderReviewWeeklySuccess
    )
  );

  const qa = program.command("qa").description("Configured Candidate QA queue");
  addJsonOption(
    qa
      .command("effectiveness")
      .description("Read-only model and effort effectiveness from persisted review receipts; invokes no model")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("qa.effectiveness", options, () => runQaEffectivenessCommand(options), renderQaEffectivenessSuccess)
  );
  addJsonOption(
    qa
      .command("list")
      .description("List checked-in active Candidates for operator QA")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("qa.list", options, () => runQaListCommand(options), renderQaListSuccess)
  );
  addJsonOption(
    qa
      .command("record")
      .description("Record an operator QA Decision against a configured Candidate revision")
      .argument("<candidate-id>", "Configured Candidate id")
      .requiredOption("--decision <decision>", "pass, fail, or needs-follow-up")
      .option("--note <text>", "Optional concise operator note")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((candidateId: string, options: { workspace: string; decision: "pass" | "fail" | "needs-follow-up"; note?: string; json?: boolean }) =>
    runCliAction(
      "qa.record",
      options,
      () => runQaRecordCommand({ workspace: options.workspace, candidateId, decision: options.decision, note: options.note }),
      renderQaRecordSuccess
    )
  );
  addJsonOption(
    qa
      .command("status")
      .description("Read-only: how far each project's checkout is from its base branch, and what its services report")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("qa.status", options, () => runQaStatusCommand(options), renderQaStatusSuccess)
  );
  addJsonOption(
    qa
      .command("fetch")
      .description("Ask origin what it has. Writes refs only — never the working tree")
      .argument("<project>", "Project slug from the QA target configuration")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((project: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "qa.fetch",
      options,
      () => runQaFetchCommand({ workspace: options.workspace, project }),
      renderQaFetchSuccess
    )
  );
  addJsonOption(
    qa
      .command("verdict")
      .description("Read-only: whether the commits waiting at origin need a service restart")
      .argument("<project>", "Project slug from the QA target configuration")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((project: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "qa.verdict",
      options,
      () => runQaVerdictCommand({ workspace: options.workspace, project }),
      renderQaVerdictSuccess
    )
  );
  addJsonOption(
    qa
      .command("switch")
      .description("Return a project's checkout to its base branch. Refuses a dirty tree; never picks any other branch")
      .argument("<project>", "Project slug from the QA target configuration")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((project: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "qa.switch",
      options,
      () => runQaSwitchCommand({ workspace: options.workspace, project }),
      renderQaSwitchSuccess
    )
  );
  addJsonOption(
    qa
      .command("restart")
      .description("Restart a project's services without touching git")
      .argument("<project>", "Project slug from the QA target configuration")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((project: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "qa.restart",
      options,
      () => runQaRestartCommand({ workspace: options.workspace, project }),
      renderQaRestartSuccess
    )
  );
  addJsonOption(
    qa
      .command("refresh")
      .description("Fast-forward a project to its base branch, then restart its services")
      .argument("<project>", "Project slug from the QA target configuration")
      .option("--skip-restart", "Bring the checkout current but leave services running")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((project: string, options: { workspace: string; skipRestart?: boolean; json?: boolean }) =>
    runCliAction(
      "qa.refresh",
      options,
      () => runQaRefreshCommand({ workspace: options.workspace, project, skipRestart: options.skipRestart }),
      renderQaRefreshSuccess
    )
  );
  addJsonOption(
    qa
      .command("pr")
      .description("Run independent read-only QA against one immutable GitHub pull-request revision")
      .argument("<pull-request-url>", "Full GitHub pull-request URL")
      .option("--reviewer <profile>", "Configured read-only coding-agent profile")
      .option("--rerun", "Run a new review even when this exact revision already has receipts")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((pullRequest: string, options: { workspace: string; reviewer?: string; rerun?: boolean; json?: boolean }) =>
    runCliAction(
      "qa.pr",
      options,
      () => runQaPrReviewCommand({
        workspace: options.workspace,
        pullRequest,
        reviewerProfile: options.reviewer,
        rerun: options.rerun
      }),
      renderQaPrReviewSuccess
    )
  );
  addJsonOption(
    qa
      .command("code-review")
      .description("Run the independent read-only exact-head code review of one immutable GitHub pull-request revision; for a managed candidate it records the code-review verdict the worker needs to integrate")
      .argument("<pull-request-url>", "Full GitHub pull-request URL")
      .option("--reviewer <profile>", "Configured read-only coding-agent profile")
      .option("--rerun", "Run a new review even when this exact revision already has receipts (the authorized retry after a failed verdict)")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((pullRequest: string, options: { workspace: string; reviewer?: string; rerun?: boolean; json?: boolean }) =>
    runCliAction(
      "qa.codeReview",
      options,
      () => runQaPrReviewCommand({
        workspace: options.workspace,
        pullRequest,
        reviewerProfile: options.reviewer,
        rerun: options.rerun,
        role: "code-review"
      }),
      renderQaPrReviewSuccess
    )
  );

  const proofTarget = program.command("proof-target").description("Configured Stable/Candidate proof targets for the Project Detail hero");
  addJsonOption(
    proofTarget
      .command("list")
      .description("List a Project's configured proof targets and resolve the demo hero state")
      .requiredOption("--project <project>", "Project id or slug")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; project: string; json?: boolean }) =>
    runCliAction(
      "proof-target.list",
      options,
      () => runProofTargetListCommand(options),
      renderProofTargetListSuccess
    )
  );
  addJsonOption(
    proofTarget
      .command("check")
      .description("Run a deterministic reachability check against a configured proof target and persist the result")
      .argument("<target-id>", "Configured proof target id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((targetId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "proof-target.check",
      options,
      () => runProofTargetCheckCommand({ workspace: options.workspace, targetId }),
      renderProofTargetCheckSuccess
    )
  );

  addJsonOption(
    program
      .command("clarify")
      .description("Evaluate unclarified Actions against the clarification rubric (dry run unless --apply)")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--project <project-id>", "Only clarify Actions in this Project")
      .option("--work <work-id>", "Clarify one Action by id, whatever its current state")
      .option("--limit <count>", "Evaluate at most this many Actions")
      .option("--apply", "Persist the results; without it nothing is written")
  ).action((options: {
    workspace: string;
    project?: string;
    work?: string;
    limit?: string;
    apply?: boolean;
    json?: boolean;
  }) =>
    runCliAction(
      "clarify",
      options,
      () => runClarifyCommand({
        workspace: options.workspace,
        projectId: options.project,
        workId: options.work,
        limit: options.limit ? Number.parseInt(options.limit, 10) : undefined,
        apply: options.apply
      }),
      renderClarifySuccess
    )
  );

  const tidyCommand = program
    .command("tidy")
    .description("Quarantine worktrees and branches whose work is already on the base branch, instead of deleting them; report everything else")
    .option("--repo <path>", "Repository to tidy", resolveInvocationPath, invocationRoot())
    .option("--workspace <path>", "Workspace path used to protect live Sessions and prepared handoffs", defaultWorkspace())
    .option("--apply", "Actually quarantine what is listed; without it nothing is changed")
    .option("--exclude-own-branches", "Leave fully merged branches you named yourself untouched; by default all merged branches are retired")
    .option("--keep-stale-branches", "Keep unmerged branches untouched for weeks instead of archiving them (archive keeps every commit; undo restores)")
    .option("--no-fetch", "Compare against the local base branch only; skip fetching origin first")
    .option("--no-github", "Skip pull-request verification even when the GitHub CLI is available");
  addJsonOption(tidyCommand).action((options: { repo?: string; workspace?: string; apply?: boolean; excludeOwnBranches?: boolean; keepStaleBranches?: boolean; fetch?: boolean; github?: boolean; json?: boolean }) =>
    runCliAction(
      "tidy",
      options,
      () => runTidyCommand({ ...options, noFetch: options.fetch === false, noGithub: options.github === false }),
      renderTidySuccess
    )
  );
  addJsonOption(
    tidyCommand
      .command("projects")
      .description("Tidy every project Arcadia knows, as the Operator app does daily; preview unless --apply")
      .option("--apply", "Actually quarantine what each preview lists, then free the files of worktrees quarantined longer than --quarantine-days")
      .option("--if-due", "Only projects not tidied in the last day (or asked for sooner), as the Operator app runs it on its timer")
      .option("--project <name>", "Only this project, by id, slug or name")
      .option("--quarantine-days <days>", `Days a retired worktree keeps its files in quarantine before --apply deletes them (default ${DEFAULT_QUARANTINE_DAYS}); its commit stays recoverable`)
      .option("--parent-pid <pid>", "Stop starting new work once this process's parent is no longer this PID (the Operator app passes its own)")
      .option("--max-minutes <minutes>", "Stop starting new work after this many minutes")
  ).action((options: { apply?: boolean; ifDue?: boolean; project?: string; quarantineDays?: string; parentPid?: string; maxMinutes?: string; json?: boolean }, command: Command) => {
    // `tidy` itself declares --apply and --json too, and Commander hands a flag to the parent when both know it.
    const parent = (command.parent as Command).opts<{ workspace?: string; apply?: boolean; json?: boolean }>();
    const workspace = parent.workspace;
    const apply = options.apply === true || parent.apply === true;
    const quarantineDays = options.quarantineDays === undefined ? undefined : Number(options.quarantineDays);
    return runCliAction("tidy.projects", { ...options, json: options.json === true || parent.json === true }, () => {
      if (quarantineDays !== undefined && (!Number.isInteger(quarantineDays) || quarantineDays < 1)) throw validationError("--quarantine-days must be a whole number of days, at least 1.");
      const parentPid = options.parentPid === undefined ? undefined : Number(options.parentPid);
      const maxMinutes = options.maxMinutes === undefined ? undefined : Number(options.maxMinutes);
      if (parentPid !== undefined && (!Number.isInteger(parentPid) || parentPid < 1)) throw validationError("--parent-pid must be a process id.");
      if (maxMinutes !== undefined && (!Number.isFinite(maxMinutes) || maxMinutes <= 0)) throw validationError("--max-minutes must be a positive number.");
      return runTidyProjectsCommand({ workspace, apply, ifDue: options.ifDue, project: options.project, quarantineDays, parentPid, maxMinutes });
    }, renderTidyProjectsSuccess);
  });
  addJsonOption(
    tidyCommand
      .command("purge")
      .description("Free the disk of worktrees quarantined longer than --older-than-days (their commits stay recoverable with `tidy undo`), and delete dependency and build-cache folders from every quarantined worktree now")
      .option("--older-than-days <days>", "Age a quarantine run must reach", String(DEFAULT_QUARANTINE_DAYS))
  ).action((options: { olderThanDays: string; json?: boolean }, command: Command) => {
    const parent = (command.parent as Command).opts<{ repo?: string; json?: boolean }>();
    const repo = parent.repo;
    return runCliAction("tidy.purge", { ...options, json: options.json === true || parent.json === true }, () => {
      const days = Number(options.olderThanDays);
      if (!Number.isInteger(days) || days < 1) throw validationError("--older-than-days must be a whole number of days, at least 1.");
      const root = repo ?? invocationRoot();
      const purge = purgeTidyQuarantine(root, { olderThanDays: days });
      const slim = slimTidyQuarantine(root);
      return createSuccess({ command: "tidy.purge", data: { repoRoot: root, ...purge, worktreesSlimmed: slim.worktreesSlimmed, failed: [...purge.failed, ...slim.failed] } });
    }, (response) => [
      `Arcadia Tidy Purge — ${response.data.repoRoot}`,
      response.data.worktreesPurged.length ? `Freed the files of ${response.data.worktreesPurged.length} quarantined worktree(s); \`arcadia tidy undo <run>\` still re-creates them at their commit.` : `Nothing quarantined longer than ${response.data.olderThanDays} days.`,
      ...(response.data.worktreesSlimmed.length ? [`Deleted node_modules and framework caches from ${response.data.worktreesSlimmed.length} more recently quarantined worktree(s); their code stays.`] : []),
      ...response.data.failed.map((entry) => `Couldn't free ${entry.path}: ${entry.error}`)
    ]);
  });
  addJsonOption(
    tidyCommand.command("list").description("List quarantined tidy runs still recoverable for this repository")
  ).action((options: { json?: boolean }, command: Command) => {
    const repo = (command.parent as Command).opts<{ repo?: string }>().repo;
    return runCliAction("tidy.list", options, () => runTidyListCommand({ repo }), renderTidyListSuccess);
  });
  addJsonOption(
    tidyCommand
      .command("undo")
      .description("Restore every branch and worktree one `tidy --apply` run quarantined, exactly to where they were")
      .argument("<run>", "Quarantine run id, from `arcadia tidy list`")
  ).action((run: string, options: { json?: boolean }, command: Command) => {
    const repo = (command.parent as Command).opts<{ repo?: string }>().repo;
    return runCliAction("tidy.undo", options, () => runTidyUndoCommand({ repo, run }), renderTidyUndoSuccess);
  });

  addJsonOption(
    program
      .command("push-unpushed")
      .description("Push every unmerged worktree branch and standalone branch that `arcadia tidy` reports has no remote copy, so no local-only work can be lost")
      .option("--repo <path>", "Repository to inspect", resolveInvocationPath, invocationRoot())
      .option("--workspace <path>", "Workspace path used to resolve the same protections tidy would check", defaultWorkspace())
      .option("--remote <name>", "Remote to push to", "origin")
      .option("--apply", "Actually push; without it this only reports what would be pushed")
      .option("--no-fetch", "Compare against the local base branch only; skip fetching origin first")
      .option("--no-github", "Skip pull-request verification even when the GitHub CLI is available")
  ).action((options: { repo?: string; workspace?: string; remote?: string; apply?: boolean; fetch?: boolean; github?: boolean; json?: boolean }) =>
    runCliAction(
      "push-unpushed",
      options,
      () => runPushUnpushedCommand({ ...options, noFetch: options.fetch === false, noGithub: options.github === false }),
      renderPushUnpushedSuccess
    )
  );

  addJsonOption(
    program
      .command("triggers")
      .description("Every deferral this repository declares, and which have fired")
      .option("--repo <path>", "Repository to read", resolveInvocationPath, invocationRoot())
  ).action((options: { repo: string; json?: boolean }) =>
    runCliAction("triggers", options, () => runTriggersCommand(options), renderTriggersSuccess)
  );

  addJsonOption(
    program
      .command("docket")
      .description("What this repository says to work on next, read only from this repository")
      .option("--repo <path>", "Repository to read", resolveInvocationPath, invocationRoot())
      .option("--project <project>", "Project slug, when the repository declares more than one")
  ).action((options: { repo: string; project?: string; json?: boolean }) =>
    runCliAction("docket", options, () => runDocketCommand(options), renderDocketSuccess)
  );

  addJsonOption(
    program
      .command("plans")
      .description("Every plan a repository holds, governed or not, and why each ungoverned one has not started")
      .option("--repo <path>", "Repository to read", resolveInvocationPath, invocationRoot())
      .option("--project <project>", "Project slug, when the repository declares more than one")
      .option("--plan <slug>", "Show one Plan's progress as a derived checklist (counts, current, next, blocked)")
      .option("--all", "With --plan, list every Action")
  ).action((options: { repo: string; project?: string; plan?: string; all?: boolean; json?: boolean }) =>
    options.plan
      ? runCliAction(
          "plans",
          options,
          () => runPlanProgressCommand({ ...options, plan: options.plan! }),
          (response) => renderPlanProgressSuccess(response, options.all)
        )
      : runCliAction("plans", options, () => runPlansCommand(options), renderPlansSuccess)
  );

  const planGroup = program.command("plan").description("Plan records derived from checked-in documents");
  addJsonOption(
    planGroup
      .command("close-out")
      .description("Derive a Plan's deterministic close-out record from its document, the session ledger and frictions. The record is a snapshot: if a Plan Action is later renamed or removed, delete the record and re-run with --write")
      .argument("<plan-slug>", "Plan slug (docs/plans/<slug>.md)")
      .option("--repo <path>", "Repository to read", resolveInvocationPath, invocationRoot())
      .option("--write", "Write docs/plans/<slug>.close-out.json (never replaces a record with a different hash)")
  ).action((planSlug: string, options: { repo: string; write?: boolean; json?: boolean }) =>
    runCliAction(
      "plan.close-out",
      options,
      () => runPlanCloseOutCommand({ repo: options.repo, planSlug, write: options.write }),
      renderPlanCloseOutSuccess
    )
  );
  addJsonOption(
    planGroup
      .command("select-next")
      .description("Preview the next Plan under Decisions 0116 and 0122 with its preflight and decision card; read-only, never activates")
      .option("--repo <path>", "Repository to read", resolveInvocationPath, invocationRoot())
      .option("--project <slug>", "Only consider this Project")
      .option("--preferences <file>", "JSON Project preference record: { projects: [{ project, included, chosenPlan }] }", resolveInvocationPath)
      .option("--workspace <path>", "Workspace for the live read-only queue and red-alert readers", defaultWorkspace())
      .option("--queue <file>", "Override the live queue: selector-shape { queues } or `advance queue --json` output", resolveInvocationPath)
      .option("--red-alerts <file>", "Override live red alerts: { alerts: [{ id, project, trigger? }] }", resolveInvocationPath)
      .option("--run-id <id>", "Current run id")
      .option("--session-id <id>", "Current session id")
      .option("--run-ask <ids>", "Comma-separated Agent Ask ids submitted by this run")
  ).action((options: { repo: string; workspace?: string; project?: string; preferences?: string; queue?: string; redAlerts?: string; runId?: string; sessionId?: string; runAsk?: string; json?: boolean }) =>
    runCliAction("plan.select-next", options, () => runPlanSelectNextCommand(options), renderPlanSelectNextSuccess)
  );

  const operatorTask = program
    .command("operator-task")
    .description("Work only the operator can do, cited against project control (ADR 0025 / Decision 0028)");
  addJsonOption(
    operatorTask
      .command("list")
      .description("List operator tasks")
      .option("--repo <path>", "Repository to read", resolveInvocationPath, invocationRoot())
      .option("--status <status>", "Status filter: waiting, done, declined, all", "waiting")
  ).action((options: { repo: string; status?: string; json?: boolean }) =>
    runCliAction(
      "operator-task.list",
      options,
      () => runOperatorTaskListCommand({
        ...options,
        status: options.status as Parameters<typeof runOperatorTaskListCommand>[0]["status"]
      }),
      renderOperatorTaskListSuccess
    )
  );
  addJsonOption(
    operatorTask
      .command("show")
      .description("Show one operator task")
      .argument("<id>", "Operator task id")
      .option("--repo <path>", "Repository to read", resolveInvocationPath, invocationRoot())
  ).action((id: string, options: { repo: string; json?: boolean }) =>
    runCliAction("operator-task.show", options, () => runOperatorTaskShowCommand({ ...options, id }), renderOperatorTaskShowSuccess)
  );
  addJsonOption(
    operatorTask
      .command("raise")
      .description("Raise a task only the operator can do")
      .argument("<asks>", "What the operator should do")
      .requiredOption("--because <reason>", "Why only the operator can do this")
      .option("--action <action-id>", "Action id already in project control this task blocks")
      .option("--decision <decision-id>", "Decision id already in project control this task blocks")
      .option("--reference <text>", "Optional free-text reference (a URL, a console name)")
      .option("--by <name>", "Who is raising this task", "agent")
      .option("--id-hint <hint>", "Readable slug hint for the task id")
      .option("--repo <path>", "Repository to write", resolveInvocationPath, invocationRoot())
  ).action((asks: string, options: {
    repo: string;
    because: string;
    action?: string;
    decision?: string;
    reference?: string;
    by?: string;
    idHint?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "operator-task.raise",
      options,
      () => runOperatorTaskRaiseCommand({ ...options, asks }),
      renderOperatorTaskRaiseSuccess
    )
  );
  addJsonOption(
    operatorTask
      .command("evidence")
      .description("Attach an agent's non-binding note that a task looks complete; never closes it")
      .argument("<id>", "Operator task id")
      .requiredOption("--note <text>", "What looks complete")
      .option("--by <name>", "Who is attaching this evidence", "agent")
      .option("--repo <path>", "Repository to write", resolveInvocationPath, invocationRoot())
  ).action((id: string, options: { repo: string; note: string; by?: string; json?: boolean }) =>
    runCliAction(
      "operator-task.evidence",
      options,
      () => runOperatorTaskEvidenceCommand({ ...options, id }),
      renderOperatorTaskEvidenceSuccess
    )
  );
  addJsonOption(
    operatorTask
      .command("close")
      .description("Close a task as done (operator-only)")
      .argument("<id>", "Operator task id")
      .option("--operator", "Confirm this is the operator closing the task")
      .option("--by <name>", "Who is closing this task", "operator")
      .option("--repo <path>", "Repository to write", resolveInvocationPath, invocationRoot())
  ).action((id: string, options: { repo: string; operator?: boolean; by?: string; json?: boolean }) =>
    runCliAction(
      "operator-task.close",
      options,
      () => runOperatorTaskCloseCommand({ ...options, id }),
      renderOperatorTaskCloseSuccess
    )
  );
  addJsonOption(
    operatorTask
      .command("decline")
      .description("Decline a task (operator-only)")
      .argument("<id>", "Operator task id")
      .requiredOption("--because <reason>", "Why this task is declined")
      .option("--operator", "Confirm this is the operator declining the task")
      .option("--by <name>", "Who is declining this task", "operator")
      .option("--repo <path>", "Repository to write", resolveInvocationPath, invocationRoot())
  ).action((id: string, options: { repo: string; because: string; operator?: boolean; by?: string; json?: boolean }) =>
    runCliAction(
      "operator-task.decline",
      options,
      () => runOperatorTaskDeclineCommand({ ...options, id }),
      renderOperatorTaskDeclineSuccess
    )
  );

  addJsonOption(program.command("go-context")
    .description("Observe each Project's existing Go resolution and ownership without journal or activity writes")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
    .option("--project <project>", "Only this Project (id or slug)")
  ).action((options: { workspace: string; project?: string; json?: boolean }) =>
    runCliAction("go-context", options, () => runGoContextCommand(options), response => [JSON.stringify(response.data, null, 2)])
  );

  const next = program
    .command("next")
    .description("Resolve the authoritative current action a coding agent should advance");
  addJsonOption(
    next
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--project <project>", "Project id or slug")
      .option("--ready", "List every Action in the active plan that could be dispatched now")
  ).action((options: { workspace: string; project?: string; ready?: boolean; json?: boolean }) =>
    options.ready
      ? runCliAction("next.ready", options, () => runNextReadyCommand(options), renderNextReadySuccess)
      : runCliAction("next", options, () => runNextCommand(options), renderNextSuccess)
  );

  addJsonOption(
    program
      .command("todo")
      .description("What is waiting on the operator: open Decisions, pending Agent Asks, open review items, waiting operator tasks, production escalations, unclarified captures and Plan Actions waiting on you, blocking first (read-only)")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--project <project>", "Only this Project (id or slug)")
      .option("--all", "Show every non-blocking item, and the stale ones, instead of the first five (open Decisions newest first, then the rest oldest first)")
      .option("--stale", "List only stale items (positive evidence they no longer wait on you), with the evidence")
      .option("--agents", "List the in-flight agent work (Sessions and managed Runs) that the default view only counts under Agents are doing")
      .addHelpText(
        "after",
        `
Done when (the rule per kind; derived each run, never stored):
  decision     the Decision document is no longer open
  agent_ask    the proposal is settled
  review_item  the review item is resolved or approved (no longer open or deferred)
  ask question  a review_item an Ask raised (listed under "Your Asks need one answer"): the same rule; answer: arcadia review approve|reject|defer <id>
  operator_task  the task is closed or declined in .arcadia/operator-tasks.jsonl (no longer waiting)
  escalation:<kind>  the production tick no longer holds the Action: it clears the row once the cause is gone
  clarify      the work item is clarified, done, or has an open review item (answer: arcadia clarify --work <id> --apply)
  plan_action  the Action is done, its question is answered (no longer question_open), or it is no longer requires_review

Limit: Decisions raised only on unmerged candidate branches are not listed: todo reads the files on disk in each Project's configured repo_path checkout (normally its base branch), so a Decision appears once its PR merges there.
Origin: every item has "origin" (a string from a field its source records, else null); see START_HERE.md.
`
      )
  ).action((options: { workspace?: string; project?: string; all?: boolean; stale?: boolean; agents?: boolean; json?: boolean }) =>
    runCliAction("todo", options, () => runTodoCommand(options), renderTodoSuccess)
  );

  addJsonOption(
    next
      .command("history")
      .description("How often dispatch was refused, and on which field")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--limit <count>", "How many recent resolutions to list", "20")
  ).action((_options: unknown, command: Command) => {
    // `next` declares --workspace too, and commander binds a repeated flag to
    // the parent. optsWithGlobals is what makes `next history --workspace X`
    // see it wherever it landed.
    const options = command.optsWithGlobals();
    return runCliAction(
      "next.history",
      options,
      () => runNextHistoryCommand({ workspace: options.workspace, limit: Number(options.limit ?? 20) }),
      renderNextHistorySuccess
    );
  });

  addJsonOption(
    program
      .command("go")
      .description("Safely reconcile a completed agent worktree and verify the next governed handoff")
      .option("--repo <path>", "Target repository or any of its worktrees", resolveInvocationPath, invocationRoot())
      .option("--source <path>", "Completed agent worktree to reconcile; defaults to --repo", resolveInvocationPath)
      .option("--agent <agent>", `Prepare the next isolated worktree: ${SESSION_AGENTS.join(", ")}`)
      .option("--apply", "Fast-forward and retire the source worktree; without it nothing is changed")
      .option("--model <model>", "Override the plan's recommended_model for the next agent session")
      .option("--effort <level>", "Override the plan's recommended_reasoning_effort for the next agent session")
      .option("--workspace <path>", "Workspace path used for the Session receipt", defaultWorkspace())
      .option("--launch", "Explicitly launch the agent in a detached tmux Session, headless by default: output streams to a Session log under the workspace and the provider exit code is recorded")
      .option("--interactive", "With --launch: start the interactive TUI (reattach with tmux) instead of the headless run; no log or exit status is recorded")
  ).action((options: { repo?: string; source?: string; agent?: string; apply?: boolean; model?: string; effort?: string; workspace?: string; launch?: boolean; interactive?: boolean; json?: boolean }) =>
    runCliAction("go", options, () => {
      if (options.agent !== undefined && !SESSION_AGENTS.includes(options.agent as SessionAgent)) {
        throw validationError(`--agent must be ${SESSION_AGENTS.join(", ")}.`, { agent: options.agent });
      }
      // Before any Git mutation: a worktree prepared for an agent that cannot
      // reach the database or the worker transport is a wasted handoff.
      if (options.apply && options.agent !== undefined) {
        assertPreparedDispatchAdmission(resolveReadyWorkspace(options.workspace).workspacePath);
      }
      return runGoCommand({ ...options, agent: options.agent as SessionAgent | undefined });
    }, renderGoSuccess)
  );

  const goBroker = program
    .command("go-broker")
    .description("Install and verify protected Arcadia go handoffs for coding agents");
  addJsonOption(
    goBroker
      .command("install")
      .description("Idempotently install the broker, shared skill, permissions, and guardrails")
  ).action((options: { json?: boolean }) =>
    runCliAction(
      "go-broker.install",
      options,
      () => runGoBrokerInstallCommand(),
      renderGoBrokerInstallSuccess
    )
  );
  addJsonOption(
    goBroker
      .command("status")
      .description("Verify the broker, shared skill, permissions, and sandbox guards")
  ).action((options: { json?: boolean }) =>
    runCliAction(
      "go-broker.status",
      options,
      () => runGoBrokerStatusCommand(),
      renderGoBrokerStatusSuccess
    )
  );
  addJsonOption(
    goBroker
      .command("ensure")
      .description(
        "Install the broker only if it is missing, stale, or failing its readiness check; a cheap no-op otherwise"
      )
  ).action((options: { json?: boolean }) =>
    runCliAction(
      "go-broker.ensure",
      options,
      () => runGoBrokerEnsureCommand(),
      renderGoBrokerEnsureSuccess
    )
  );

  const docs = program.command("docs").description("Managed documentation across every Project repository");
  addJsonOption(
    docs
      .command("sync")
      .description("Ingest managed docs into Arcadia (dry run unless --apply)")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--project <project>", "Only crawl one Project, by id or slug")
      .option("--apply", "Persist the changes; without it nothing is written")
  ).action((options: { workspace: string; project?: string; apply?: boolean; json?: boolean }) =>
    runCliAction(
      "docs.sync",
      options,
      () => runDocsSyncCommand(options),
      renderDocsSyncSuccess
    )
  );

  const gate = program
    .command("gate")
    .description("Mark operator-owned gates on the declared North Star");

  addJsonOption(
    gate
      .command("complete <gateId>")
      .description("Mark one operator-owned gate done")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((gateId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "gate.complete",
      options,
      () => runGateStatusCommand({ workspace: options.workspace, gateId, status: "done" }),
      renderGateSuccess
    )
  );

  addJsonOption(
    gate
      .command("reopen <gateId>")
      .description("Return one operator-owned gate to open")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((gateId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "gate.reopen",
      options,
      () => runGateStatusCommand({ workspace: options.workspace, gateId, status: "open" }),
      renderGateSuccess
    )
  );

  addJsonOption(
    program
      .command("now")
      .description("The one screen: how far the declared North Star is, and the single next move toward it")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--narrate", "Ask local Intelligence to write the orientation paragraph", false)
      .option("--window <days>", "Attention window in days", "7")
  ).action((options: { workspace: string; narrate?: boolean; window?: string; json?: boolean }) =>
    runCliAction(
      "now",
      options,
      () =>
        runNowCommand({
          workspace: options.workspace,
          narrate: Boolean(options.narrate),
          windowDays: Number.parseInt(options.window ?? "7", 10) || 7
        }),
      renderNowSuccess
    )
  );

  addJsonOption(
    program
      .command("path")
      .description("Every documented step between today and the declared North Star, in dependency order")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("path", options, () => runPathCommand({ workspace: options.workspace }), renderPathSuccess)
  );

  addJsonOption(
    program
      .command("journey <action>")
      .description("One Action's rover journey (<project>/<action>, or <project>/current for the Project's current Action; <project>/plan:<slug> or <project>/plan:current for a whole Plan): launch, victories, obstacles, now and the way ahead; read-only")
      .option("--workspace <path>", "Workspace path")
  ).action((actionKey: string, options: { workspace?: string; json?: boolean }) =>
    runCliAction("journey", options, () => runJourneyCommand({ actionKey, workspace: options.workspace }), renderJourneySuccess)
  );

  const hostYield = program.command("host-yield").description("Timed lease that asks the operator's Codex app work on this Mac to give the host to a production run, and gives it back; grants no production authority");
  addJsonOption(hostYield.command("status").description("Show the lease, time left and processes acted on; an expired lease is reverted and cleared"))
    .action((options: { json?: boolean }) => runCliAction("host-yield.status", options, () => runHostYieldStatusCommand(), renderHostYieldStatus));
  addJsonOption(
    hostYield.command("pause")
      .description("Write a lease and act on processes running under the Codex app: yield (cooperative only) or throttle (background priority, default); freeze is not available until a Decision records it")
      .option("--reason <text>", "Why, shown to the paused work (required)")
      .option("--ttl <duration>", "Lease length such as 90m or 2h (default 90m, max 4h)")
      .option("--level <level>", "yield or throttle (default throttle); freeze is refused")
      .option("--owner <name>", "Who holds the lease (default signal)")
      .option("--include-cli", "Also act under codex CLI processes outside the app (Arcadia launchd agents and arcadia-* tmux panes stay excluded)")
      .option("--dry-run", "List the processes that would be acted on; write and touch nothing")
  ).action((options: { reason?: string; ttl?: string; level?: string; owner?: string; includeCli?: boolean; dryRun?: boolean; json?: boolean }) =>
    runCliAction("host-yield.pause", options, () => runHostYieldPauseCommand(options), renderHostYieldPause));
  addJsonOption(hostYield.command("renew").description("Extend the active lease from now").option("--ttl <duration>", "New length from now (default 90m, max 4h)").option("--level <level>", "Accepted only to refuse freeze; renew never changes the level"))
    .action((options: { ttl?: string; level?: string; json?: boolean }) => runCliAction("host-yield.renew", options, () => runHostYieldRenewCommand(options), renderHostYieldStatus));
  addJsonOption(hostYield.command("resume").description("Revert every process the lease acted on (and any live Codex app descendant left in background priority), then clear it").option("--force", "Clear an unreadable lease or one whose revert partly failed"))
    .action((options: { force?: boolean; json?: boolean }) => runCliAction("host-yield.resume", options, () => runHostYieldResumeCommand(options), renderHostYieldResume));
  const roles = program.command("roles").description("Read the governed role registry; grants no authority");
  addJsonOption(roles.option("--workspace <path>", "Read-only workspace config override")).action((options: { workspace?: string; json?: boolean }) =>
    runCliAction("roles", options, () => runRolesCommand(options), renderRolesSuccess));
  addJsonOption(roles.command("show <id>").option("--workspace <path>", "Read-only workspace config override")).action((id: string, _options: { workspace?: string; json?: boolean }, command: Command) => {
    const options: { workspace?: string; json?: boolean } = command.optsWithGlobals();
    return runCliAction("roles show", options, () => runRolesCommand({ ...options, id }), renderRolesSuccess);
  });
  const role = program.command("role").description("Read a governed specialist brief");
  addJsonOption(role.command("brief")
    .requiredOption("--role <id>", "Registered role ID")
    .requiredOption("--agent <agent>", "codex, claude or opencode")
    .option("--tier <tier>", "light, standard or heavy; default: workspace sessionStartTier (light)")
    .option("--action <ref>", "Exact plan-slug#action-id")
    .option("--specialization <label>", "Domain label only; cannot grant permissions")
    .option("--requested-by <role>", "Validate native delegate eligibility for this requester role; pair with --depth")
    .option("--depth <number>", "Requester depth (top-level Lead is 0); pair with --requested-by", (value: string) => /^\d+$/.test(value) ? Number(value) : NaN)
    .option("--repo <path>", "Repository to read the Action from", resolveInvocationPath, invocationRoot())
    .option("--workspace <path>", "Read-only workspace config override"))
    .action((options: { role: string; agent: string; tier?: string; action?: string; specialization?: string; requestedBy?: string; depth?: number; repo: string; workspace?: string; json?: boolean }) =>
      runCliAction("role brief", options, () => runRoleBriefCommand({ ...options, repoRoot: options.repo }), renderRoleBriefSuccess));

  const identityCommand = program
    .command("identity")
    .description("Semantic agent identities: who each coding agent signs commits and comments as");
  addJsonOption(
    identityCommand
      .command("resolve")
      .description(
        "The semantic identity one coding agent commits or posts comments under, for a session Arcadia did not " +
          "launch itself (an interactive terminal, Claude Code, Codex, or anything outside `arcadia session launch`)"
      )
      .requiredOption("--agent <agent>", "codex, claude, or opencode")
      .option("--tier <tier>", "light, standard, or heavy -- resolves the identity directly")
      .option("--model <model>", "A concrete model, resolved to a tier via the tier registry (needs --effort as fallback)")
      .option("--effort <effort>", "Reasoning effort, used when --model does not resolve to a known tier")
      .option("--role <role>", "builder (default) or critic -- critic is for adversarial feedback: a code review finding or a plan critique/refinement", "builder")
  ).action((options: { agent: string; tier?: string; model?: string; effort?: string; role?: string; json?: boolean }) =>
    runCliAction(
      "identity resolve",
      options,
      () =>
        runIdentityResolveCommand({
          agent: options.agent,
          tier: options.tier ?? null,
          model: options.model ?? null,
          effort: options.effort ?? null,
          role: options.role ?? null
        }),
      renderIdentityResolveSuccess
    )
  );

  addJsonOption(
    identityCommand
      .command("roster")
      .description("Every platform's given name, tier surnames, critic title and local address, plus the operator rule")
  ).action((options: { json?: boolean }) =>
    runCliAction("identity roster", options, () => runIdentityRosterCommand(), renderIdentityRosterSuccess)
  );

  addJsonOption(
    program
      .command("portfolio")
      .description("Executive view of every Project: work in flight, clarity, and Decisions waiting")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction("portfolio", options, () => runPortfolioCommand(options), renderPortfolioSuccess)
  );

  const way = addJsonOption(
    program
      .command("way")
      .description("Report which projects have drifted from the canonical Arcadia Way text")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  );
  way.action((options: { workspace: string; json?: boolean }) =>
    runCliAction("way", options, () => runWayStatusCommand(options), renderWayStatusSuccess)
  );
  addJsonOption(
    way
      .command("lookup")
      .alias("find")
      .alias("consult")
      .description("Find the exact Way passages that answer a question, within a byte budget (read-only, no model, no database)")
      .argument("<question>", "The question or operation to look up")
      .option("--budget <bytes>", "Most excerpt bytes to return (default 1500)")
      .option("--limit <n>", "Most passages to return (default 3)")
  ).action((question: string, _options: unknown, cmd: Command) => {
    // The parent `way` command also declares --json, so read the merged options.
    const merged: { budget?: string; limit?: string; json?: boolean } = cmd.optsWithGlobals();
    return runCliAction("way.lookup", merged, () => runWayLookupCommand({ question, budget: merged.budget, limit: merged.limit }), renderWayLookupSuccess);
  });
  addJsonOption(
    way
      .command("propagate")
      .description("Prepare one isolated candidate and open one reviewable pull request per adopting repository with Way changes")
      .argument("[project-id]", "Restrict to one project id or name; every adopting project otherwise")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--dry-run", "Report what would happen without writing, committing, or pushing anything")
      .option("--if-due", "Only projects whose update is due, as the Operator app runs it on its timer")
      .option("--learning-only", "Install only the Learn retrieval bootstrap and learning guidance in already compact adoptions")
      .option("--agent <agent>", "Commit identity agent (required for apply: codex, claude, or opencode)")
      .option("--tier <tier>", "Commit identity tier (required for apply: light, standard, or heavy)")
  ).action((projectId: string | undefined, _options: unknown, cmd: Command) => {
    // The parent `way` command also declares --workspace and --json and takes them first, so read the merged options.
    const options: { workspace: string; dryRun?: boolean; ifDue?: boolean; learningOnly?: boolean; agent?: string; tier?: string; json?: boolean } = cmd.optsWithGlobals();
    return runCliAction(
      "way.propagate",
      options,
      () => runWayPropagateCommand({ workspace: options.workspace, project: projectId, dryRun: options.dryRun, ifDue: options.ifDue, learningOnly: options.learningOnly, agent: options.agent, tier: options.tier }),
      renderWayPropagateSuccess
    );
  });

  const worker = program.command("worker").description("Background execution worker daemon");

  worker
    .command("start")
    .description("Start the worker daemon and process queued execution runs")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
    .action((options: { workspace: string }) => runWorkerStartCommand(options));

  worker
    .command("stop")
    .description("Stop the running worker daemon")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
    .action((options: { workspace: string }) => runWorkerStopCommand(options));

  worker
    .command("status")
    .description("Show whether the worker daemon is running")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
    .action((options: { workspace: string }) => runWorkerStatusCommand(options));

  worker
    .command("install")
    .description("Install worker as a launchd service (macOS) that starts on login")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
    .option("--replace-label <label>", "Decision 0161 (START card only): rewrite this live com.arcadia.local.<key>.worker agent as the protected compiled worker of the release running this command, and restart it")
    .action((options: { workspace: string; replaceLabel?: string }) => runWorkerInstallCommand(options));

  worker
    .command("uninstall")
    .description("Remove the launchd service and stop the worker")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
    .action((options: { workspace: string }) => runWorkerUninstallCommand(options));

  const intelligence = program
    .command("intelligence")
    .description("Generic local structured-generation service (Arcadia Intelligence v0.1)");

  intelligence
    .command("serve")
    .description("Start the Arcadia Intelligence API and in-process worker in the foreground")
    .option("--workspace <path>", "Workspace path", defaultWorkspace())
    .option("--port <number>", "HTTP port", (value) => Number.parseInt(value, 10))
    .action((options: { workspace: string; port?: number }) => runIntelligenceServeCommand(options));

  addJsonOption(
    intelligence
      .command("smoke-image")
      .description("Submit and run one local image-generation smoke job")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--prompt <text>", "Image prompt")
      .option("--route <name>", "Local image route name")
      .option("--idempotency-key <key>", "Optional idempotency key")
  ).action((options: {
    workspace: string;
    prompt?: string;
    route?: string;
    idempotencyKey?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "intelligence.smoke-image",
      options,
      () => runIntelligenceImageSmokeCommand(options),
      renderIntelligenceImageSmokeSuccess
    )
  );

  addJsonOption(
    intelligence
      .command("smoke-speech")
      .description("Submit and run one local text-to-speech smoke job (requires ARCADIA_SPEECH_LOCAL_ROUTE, a LiteLLM model alias)")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--text <text>", "Text to synthesize")
      .option("--voice-id <id>", "Semantic Arcadia voice id (e.g. arcadia.narrator)")
      .option("--route <name>", "Local speech route/model alias")
      .option("--idempotency-key <key>", "Optional idempotency key")
  ).action((options: {
    workspace: string;
    text?: string;
    voiceId?: string;
    route?: string;
    idempotencyKey?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "intelligence.smoke-speech",
      options,
      () => runIntelligenceSpeechSmokeCommand(options),
      renderIntelligenceSpeechSmokeSuccess
    )
  );

  addJsonOption(
    intelligence
      .command("narrate")
      .description("Narrate text, a file, a PR body, or a GitHub issue's commentary into one WAV via the local speech route (requires ARCADIA_SPEECH_LOCAL_ROUTE, a LiteLLM model alias)")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--text <text>", "Text to narrate")
      .option("--file <path>", "Read narration text from a local file")
      .option("--issue <ref>", "GitHub issue URL, owner/repo#number, or number (with --repo)")
      .option("--pull-request <ref>", "Narrate only a GitHub PR body (URL, owner/repo#number, or number with --repo)")
      .option("--repo <owner/name>", "Repository for a bare --issue or --pull-request number")
      .option("--voice-id <id>", "Semantic Arcadia voice id (e.g. arcadia.narrator)")
      .option("--route <name>", "Local speech route/model alias")
      .option("--out <path>", "Output WAV path (default: <workspace>/artifacts/narration/)")
      .option("--max-chunk-chars <n>", "Maximum characters per synthesized chunk", (value) => Number.parseInt(value, 10))
      .option("--idempotency-key <key>", "Optional base idempotency key")
  ).action((options: {
    workspace: string;
    text?: string;
    file?: string;
    issue?: string;
    pullRequest?: string;
    repo?: string;
    voiceId?: string;
    route?: string;
    out?: string;
    maxChunkChars?: number;
    idempotencyKey?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "intelligence.narrate",
      options,
      () => runIntelligenceNarrateCommand(options),
      renderIntelligenceNarrateSuccess
    )
  );

  addJsonOption(
    intelligence
      .command("list-jobs")
      .description("List recent Arcadia Intelligence jobs for a given clientApp (read-only history)")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .requiredOption("--client-app <name>", "clientApp to filter by")
      .option("--limit <n>", "Maximum number of jobs to return", "20")
  ).action((options: { workspace: string; clientApp: string; limit?: string; json?: boolean }) =>
    runCliAction(
      "intelligence.list-jobs",
      options,
      () => runIntelligenceListJobsCommand({
        workspace: options.workspace,
        clientApp: options.clientApp,
        limit: options.limit ? Number(options.limit) : undefined
      }),
      renderIntelligenceListJobsSuccess
    )
  );

  addJsonOption(
    intelligence
      .command("usage")
      .description("Show read-only current-day Intelligence usage and coding-agent availability")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--refresh", "Request a fresh provider usage snapshot")
  ).action((options: { workspace: string; refresh?: boolean; json?: boolean }) =>
    runCliAction(
      "intelligence.usage",
      options,
      () => runIntelligenceUsageCommand(options),
      renderIntelligenceUsageSuccess
    )
  );

  const orientation = program
    .command("orientation")
    .description("Daily Orientation Packet: a small Context Ledger, composed daily, corrected by reply");

  const orientationEntry = orientation
    .command("entry")
    .description("Manage Context Ledger entries");

  addJsonOption(
    orientationEntry
      .command("add")
      .description("Add a Context Ledger entry")
      .requiredOption("--type <type>", "active_concern|standing_responsibility|time_bound|parked_idea")
      .requiredOption("--title <text>", "One-line orientation fact")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--area <name>", "Life area (work, art, family, ideas, ...)")
      .option("--priority <level>", "low|normal|high|critical")
      .option("--horizon <horizon>", "now|soon|later|someday")
      .option("--due-at <iso>", "Hard date, ISO-8601 (time_bound entries)")
      .option("--effort <size>", "Coarse time cost: quick (≤15m) | short (≤1h) | session (1–3h) | project (multi-session)")
      .option("--detail <text>", "Optional longer context")
      .option("--source <source>", "cli|discord|admin|seed", "cli")
  ).action((options: {
    workspace: string;
    type: string;
    title: string;
    area?: string;
    priority?: string;
    horizon?: string;
    dueAt?: string;
    effort?: string;
    detail?: string;
    source?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "orientation.entry.add",
      options,
      () => runOrientationEntryAddCommand({
        workspace: options.workspace,
        entryType: options.type as never,
        title: options.title,
        area: options.area,
        priority: options.priority as never,
        horizon: options.horizon as never,
        dueAt: options.dueAt,
        effort: parseEffortOption(options.effort) ?? undefined,
        detail: options.detail,
        source: options.source as never
      }),
      renderOrientationEntrySuccess
    )
  );

  addJsonOption(
    orientationEntry
      .command("list")
      .description("List live Context Ledger entries (or --all for every status)")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--all", "Include completed/dropped entries")
  ).action((options: { workspace: string; all?: boolean; json?: boolean }) =>
    runCliAction(
      "orientation.entry.list",
      options,
      () => runOrientationEntryListCommand(options),
      renderOrientationEntryListSuccess
    )
  );

  addJsonOption(
    orientationEntry
      .command("confirm <entryId>")
      .description("Confirm an entry is still true, refreshing its staleness clock")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((entryId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "orientation.entry.confirm",
      options,
      () => runOrientationEntryConfirmCommand({ workspace: options.workspace, entryId }),
      renderOrientationEntrySuccess
    )
  );

  addJsonOption(
    orientationEntry
      .command("complete <entryId>")
      .description("Mark an entry completed (leaves the live set)")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((entryId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "orientation.entry.complete",
      options,
      () => runOrientationEntryCompleteCommand({ workspace: options.workspace, entryId }),
      renderOrientationEntrySuccess
    )
  );

  addJsonOption(
    orientationEntry
      .command("drop <entryId>")
      .description("Drop an entry (leaves the live set without completing it)")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((entryId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "orientation.entry.drop",
      options,
      () => runOrientationEntryDropCommand({ workspace: options.workspace, entryId }),
      renderOrientationEntrySuccess
    )
  );

  addJsonOption(
    orientationEntry
      .command("update <entryId>")
      .description("Update an entry's fields, refreshing its staleness clock")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--title <text>", "New title")
      .option("--detail <text>", "New detail")
      .option("--area <name>", "New area")
      .option("--priority <level>", "low|normal|high|critical")
      .option("--horizon <horizon>", "now|soon|later|someday")
      .option("--due-at <iso>", "New hard date, ISO-8601")
      .option("--effort <size>", "quick|short|session|project, or none to clear the size")
  ).action((entryId: string, options: {
    workspace: string;
    title?: string;
    detail?: string;
    area?: string;
    priority?: string;
    horizon?: string;
    dueAt?: string;
    effort?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "orientation.entry.update",
      options,
      () => runOrientationEntryUpdateCommand({
        workspace: options.workspace,
        entryId,
        title: options.title,
        detail: options.detail,
        area: options.area,
        priority: options.priority as never,
        horizon: options.horizon as never,
        dueAt: options.dueAt,
        effort: parseEffortOption(options.effort)
      }),
      renderOrientationEntrySuccess
    )
  );

  addJsonOption(
    orientation
      .command("fits")
      .description("\"I have N minutes — what fits?\" Deterministic: filters by effort, ranks by urgency")
      .requiredOption("--minutes <n>", "Minutes actually available right now")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--limit <n>", "Maximum number of suggestions", "3")
  ).action((options: { workspace: string; minutes: string; limit?: string; json?: boolean }) =>
    runCliAction(
      "orientation.fits",
      options,
      () => runOrientationFitsCommand({
        workspace: options.workspace,
        minutes: Number(options.minutes),
        limit: options.limit ? Number(options.limit) : undefined
      }),
      renderOrientationFitsSuccess
    )
  );

  addJsonOption(
    orientation
      .command("timeline")
      .description("Every sized item drawn to the same scale, measured against what today holds")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--date <yyyy-mm-dd>", "Compare against this day's capacity, defaults to today")
  ).action((options: { workspace: string; date?: string; json?: boolean }) =>
    runCliAction(
      "orientation.timeline",
      options,
      () => runOrientationTimelineCommand({ workspace: options.workspace, localDate: options.date }),
      renderOrientationTimelineSuccess
    )
  );

  const orientationCapacity = orientation
    .command("capacity")
    .description("The one-line daily note of how much time today actually holds");

  addJsonOption(
    orientationCapacity
      .command("set")
      .description("State (or amend) today's capacity")
      .requiredOption("--note <text>", "One line in your own words, e.g. \"one client session + ~1h of gaps; evening gone\"")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--session-blocks <n>", "How many protected 1–3h blocks today holds (0 is meaningful)")
      .option("--fragment-minutes <n>", "Total minutes of small gaps between commitments")
      .option("--date <yyyy-mm-dd>", "Local date, defaults to today")
  ).action((options: {
    workspace: string;
    note: string;
    sessionBlocks?: string;
    fragmentMinutes?: string;
    date?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "orientation.capacity.set",
      options,
      () => runOrientationCapacitySetCommand({
        workspace: options.workspace,
        note: options.note,
        sessionBlocks: options.sessionBlocks === undefined ? undefined : Number(options.sessionBlocks),
        fragmentMinutes: options.fragmentMinutes === undefined ? undefined : Number(options.fragmentMinutes),
        localDate: options.date
      }),
      renderOrientationCapacitySuccess
    )
  );

  addJsonOption(
    orientationCapacity
      .command("show")
      .description("Show the capacity stated for a local day")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--date <yyyy-mm-dd>", "Local date, defaults to today")
  ).action((options: { workspace: string; date?: string; json?: boolean }) =>
    runCliAction(
      "orientation.capacity.show",
      options,
      () => runOrientationCapacityShowCommand({ workspace: options.workspace, localDate: options.date }),
      renderOrientationCapacityShowSuccess
    )
  );

  addJsonOption(
    orientationCapacity
      .command("clear")
      .description("Remove a day's capacity note (the packet falls back to its pre-capacity form)")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--date <yyyy-mm-dd>", "Local date, defaults to today")
  ).action((options: { workspace: string; date?: string; json?: boolean }) =>
    runCliAction(
      "orientation.capacity.clear",
      options,
      () => runOrientationCapacityClearCommand({ workspace: options.workspace, localDate: options.date }),
      renderOrientationCapacityClearSuccess
    )
  );

  const orientationPacket = orientation
    .command("packet")
    .description("Compose and track daily Morning Packets");

  addJsonOption(
    orientationPacket
      .command("compose")
      .description("Compose today's packet (deterministic; --if-due is idempotent per local day)")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--if-due", "Succeed with alreadySent:true instead of erroring if today's packet already exists")
      .option("--no-daily-advantage", "Omit the Daily Advantage project-work line")
  ).action((options: { workspace: string; ifDue?: boolean; dailyAdvantage?: boolean; json?: boolean }) =>
    runCliAction(
      "orientation.packet.compose",
      options,
      () => runOrientationPacketComposeCommand({
        workspace: options.workspace,
        ifDue: options.ifDue,
        includeDailyAdvantage: options.dailyAdvantage
      }),
      renderOrientationPacketComposeSuccess
    )
  );

  addJsonOption(
    orientationPacket
      .command("export <packetId>")
      .description("Project a Morning Packet into the configured Obsidian vault, adding a local-AI perspective when absent")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((packetId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "orientation.packet.export",
      options,
      () => runOrientationPacketExportCommand({ workspace: options.workspace, packetId }),
      renderOrientationPacketExportSuccess
    )
  );

  addJsonOption(
    orientationPacket
      .command("mark-sent <packetId>")
      .description("Record the Discord message id a composed packet was pushed as")
      .requiredOption("--message-id <id>", "Discord message id")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((packetId: string, options: { workspace: string; messageId: string; json?: boolean }) =>
    runCliAction(
      "orientation.packet.mark-sent",
      options,
      () => runOrientationPacketMarkSentCommand({ workspace: options.workspace, packetId, messageId: options.messageId }),
      renderOrientationPacketMarkSentSuccess
    )
  );

  addJsonOption(
    orientationPacket
      .command("list")
      .description("List recently composed packets")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--limit <n>", "Maximum number to return", "10")
  ).action((options: { workspace: string; limit?: string; json?: boolean }) =>
    runCliAction(
      "orientation.packet.list",
      options,
      () => runOrientationPacketListCommand({ workspace: options.workspace, limit: options.limit ? Number(options.limit) : undefined }),
      renderOrientationPacketListSuccess
    )
  );

  addJsonOption(
    orientation
      .command("reply <text>")
      .description("Interpret a reply (one Intelligence call) into Context Ledger operations and apply them")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--source <source>", "cli|discord|admin", "cli")
      .option("--focused-entry-id <id>", "Prefer this entry when the reply is ambiguous between it and another")
  ).action((text: string, options: { workspace: string; source?: string; focusedEntryId?: string; json?: boolean }) =>
    runCliAction(
      "orientation.reply",
      options,
      () => runOrientationReplyCommand({
        workspace: options.workspace,
        text,
        source: options.source as never,
        focusedEntryId: options.focusedEntryId
      }),
      renderOrientationReplySuccess
    )
  );

  const time = program
    .command("time")
    .description("Log and review real time spent — described roughly, never clocked precisely");

  addJsonOption(
    time
      .command("log")
      .description("Log a block of work you already did")
      .requiredOption("--minutes <n>", "Roughly how long it took")
      .requiredOption("--description <text>", "What you did, in your own words")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--at <hh:mm>", "Roughly when it started, local clock")
      .option("--entry <entryId>", "Ledger entry this work was about")
      .option("--date <yyyy-mm-dd>", "Local date the work happened, defaults to today")
  ).action((options: {
    workspace: string;
    minutes: string;
    description: string;
    at?: string;
    entry?: string;
    date?: string;
    json?: boolean;
  }) =>
    runCliAction(
      "time.log",
      options,
      () => runTimeLogCommand({
        workspace: options.workspace,
        minutes: Number(options.minutes),
        description: options.description,
        at: options.at,
        entryId: options.entry,
        localDate: options.date
      }),
      renderTimeLogSuccess
    )
  );

  addJsonOption(
    time
      .command("list")
      .description("Show logged time")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--days <n>", "How many days back to include, including today", "1")
      .option("--date <yyyy-mm-dd>", "Last day of the window, defaults to today")
  ).action((options: { workspace: string; days?: string; date?: string; json?: boolean }) =>
    runCliAction(
      "time.list",
      options,
      () => runTimeListCommand({
        workspace: options.workspace,
        days: options.days ? Number(options.days) : undefined,
        localDate: options.date
      }),
      renderTimeListSuccess
    )
  );

  addJsonOption(
    program
      .command("activity")
      .description("The interaction log Arcadia keeps for free — when you were in it, and about what")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--days <n>", "How many days back to include, including today", "1")
      .option("--date <yyyy-mm-dd>", "Last day of the window, defaults to today")
  ).action((options: { workspace: string; days?: string; date?: string; json?: boolean }) =>
    runCliAction(
      "activity.list",
      options,
      () => runActivityListCommand({
        workspace: options.workspace,
        days: options.days ? Number(options.days) : undefined,
        localDate: options.date
      }),
      renderActivityListSuccess
    )
  );

  addJsonOption(
    program
      .command("timeline")
      .description("The workspace's unified event stream across every Project and coding agent (commits, worktrees, Sessions, Asks, Decisions, governed records, production, operator scripts); read-only and unrecorded")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--since <time>", "Window start: ISO time or a look-back from the window end (30m, 6h, 1d, 2w); default 24h")
      .option("--until <time>", "Window end: ISO time or a look-back from now; default now")
      .option("--as-of <time>", "Rewind: the workspace as of this time (active worktrees and Sessions, pointers, production, kinds of work) plus the events before it")
      .option("--project <slug>", "Only this Project")
      .option("--tool <tool>", `Only this agent tool: ${AGENT_TOOLS.join(", ")}`)
      .option("--kind <workKind>", `Only this kind of work: ${WORK_KINDS.join(", ")}`)
      .option("--limit <n>", "Show at most the newest n events (default 200)")
      .option("--pull-requests", "Also read GitHub pull requests (gh api GET; network)")
      .option("--ndjson", "One JSON event per line")
      .option("--follow", "Keep polling and stream new events until interrupted (NDJSON with --json or --ndjson)")
      .option("--interval <seconds>", "Polling interval for --follow (default 15)")
  ).action(async (options: TimelineCommandOptions & { json?: boolean; ndjson?: boolean; follow?: boolean }) => {
    if (options.follow) {
      const json = Boolean(options.json || options.ndjson);
      const controller = new AbortController();
      const stop = () => controller.abort();
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      try {
        await runTimelineFollow(options, { json, signal: controller.signal, write: (line) => process.stdout.write(`${line}\n`) });
      } catch (error) {
        const normalized = normalizeError(error);
        writeFailure(createFailure("timeline", normalized, options.workspace ? path.resolve(options.workspace) : undefined), { json });
        process.exitCode = normalized.exitCode;
      } finally {
        process.off("SIGINT", stop);
        process.off("SIGTERM", stop);
      }
      return;
    }
    if (options.ndjson) {
      // One event per line and nothing else: no envelope, and no blank line when there are no events.
      try {
        for (const line of renderTimelineNdjson(await runTimelineCommand(options))) process.stdout.write(`${line}\n`);
      } catch (error) {
        // A consumer reading NDJSON gets one JSON line for the failure too.
        const normalized = normalizeError(error);
        process.stdout.write(`${JSON.stringify(createFailure("timeline", normalized, options.workspace ? path.resolve(options.workspace) : undefined))}\n`);
        process.exitCode = normalized.exitCode;
      }
      return;
    }
    await runCliAction("timeline", options, () => runTimelineCommand(options), renderTimelineSuccess);
  });

  // Joins the existing `report` group (report status) rather than starting a
  // rival one — these are the same question at different time scales.
  for (const kind of ["daily", "weekly"] as const) {
    addJsonOption(
      report
        .command(kind)
        .description(kind === "daily" ? "Today's story" : "The last seven days")
        .option("--workspace <path>", "Workspace path", defaultWorkspace())
        .option("--date <yyyy-mm-dd>", "Last day of the window, defaults to today")
    ).action((options: { workspace: string; date?: string; json?: boolean }) =>
      runCliAction(
        `report.${kind}`,
        options,
        () => runReportCommand({ workspace: options.workspace, kind, localDate: options.date }),
        renderReportSuccess
      )
    );
  }

  const missionControl = program
    .command("mission-control")
    .description("Mission Control view: an overview across Life, Projects, and Decisions");

  addJsonOption(
    missionControl
      .command("overview")
      .description("Cross-tower overview: needs-you-now plus one summary per tower")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "mission-control.overview",
      options,
      () => runMissionControlOverviewCommand(options),
      renderMissionControlOverviewSuccess
    )
  );

  addJsonOption(
    missionControl
      .command("node <nodeId>")
      .description("Zoom into one node: its status, action items, context channel, and children")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
  ).action((nodeId: string, options: { workspace: string; json?: boolean }) =>
    runCliAction(
      "mission-control.node",
      options,
      () => runMissionControlNodeCommand({ workspace: options.workspace, nodeId }),
      renderMissionControlNodeSuccess
    )
  );

  addJsonOption(
    missionControl
      .command("fits")
      .description("What fits the time you actually have right now — deterministic, no model call")
      .requiredOption("--minutes <n>", "Minutes actually available")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--limit <n>", "Maximum number of suggestions", "3")
  ).action((options: { workspace: string; minutes: string; limit?: string; json?: boolean }) =>
    runCliAction(
      "mission-control.fits",
      options,
      () => runMissionControlFitsCommand({
        workspace: options.workspace,
        minutes: Number(options.minutes),
        limit: options.limit ? Number(options.limit) : undefined
      }),
      renderMissionControlFitsSuccess
    )
  );

  addJsonOption(
    missionControl
      .command("reply <nodeId> <text>")
      .description("Interpret a reply for whichever node this is, dispatching to the right interpreter")
      .option("--workspace <path>", "Workspace path", defaultWorkspace())
      .option("--source <source>", "cli|dashboard", "cli")
  ).action((nodeId: string, text: string, options: { workspace: string; source?: string; json?: boolean }) =>
    runCliAction(
      "mission-control.reply",
      options,
      () => runMissionControlReplyCommand({ workspace: options.workspace, nodeId, text, source: options.source as never }),
      renderMissionControlReplySuccess
    )
  );

  // Decision 0082: one choke point refuses the short named list of host-global
  // and production commands while an experiment workspace is resolved. It
  // runs before every action, and allowed commands pass without resolving
  // anything (src/workspace/experimentGuard.ts).
  program.hook("preAction", (_program, actionCommand) => {
    invokedCommandKey = commandKey(actionCommand);
    const verdict = guardCommandInvocation(actionCommand);
    if (!verdict) return;
    recordCliActivity({
      command: verdict.key.replaceAll(" ", "."),
      workspace: verdict.workspace,
      outcome: "error",
      durationMs: 0,
      errorCode: verdict.refused.code
    });
    throw verdict.refused;
  });

  return program;
}

if (isMainModule()) {
  const program = buildProgram();
  program.parseAsync(process.argv).catch((error: unknown) => {
    // Commander's own help/version exits (bare `arcadia`, `arcadia --help`)
    // arrive here as CommanderErrors too, because the program suppresses
    // Commander's writeErr to keep its own JSON error format from being
    // doubled up with Commander's plain-text one. That suppression also ate
    // Commander's help text, since `help({ error: true })` writes through
    // writeErr. Print it explicitly instead of routing it through the
    // command-failure JSON formatter, which had nothing useful to say about
    // "no command given".
    if (error instanceof CommanderError && error.code.startsWith("commander.help")) {
      process.stdout.write(program.helpInformation());
      process.exitCode = error.exitCode === 0 ? 0 : 1;
      return;
    }

    const normalized = normalizeError(error);
    const context = { json: wantsJson(process.argv) };
    writeFailure(createFailure(commandNameFromArgv(process.argv), normalized, workspaceFromArgv(process.argv)), context);
    process.exitCode = normalized.exitCode;
  });
}

function isMainModule(): boolean {
  if (!process.argv[1]) {
    return false;
  }

  try {
    return realpathSync(path.resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

interface ProductionCliOptions {
  workspace: string;
  project: string[];
  plan: string[];
  action?: string[];
  provider: string[];
  intent?: string;
  concurrency?: string;
  transitions?: string;
  remotePreservation?: boolean;
  integrationGrantDecision?: string;
  integrationGrantExpiresAt?: string;
  integrationGrantAction?: string[];
  integrationGrantMergePullRequest?: boolean;
  rehearsalExceptionExpiresAt?: string;
  packetApprovalExpiresAt?: string;
  json?: boolean;
}

function collectRepeatable(value: string, previous: string[]): string[] {
  return [...previous, value];
}

/**
 * `ping` defaults to `send`, so `arcadia ping list` would queue a real operator
 * ping reading "list" (issue #2570), and `arcadia ping show <id>` one reading
 * "show <id>" (issue #2592). A message whose first word is a likely-but-missing
 * read subcommand, of any length, is refused unless the word right after `ping`
 * is an explicit `send` or `--`; `ping send show me` and `ping -- show me` still send.
 * Commander consumes both words, so the root's raw argv is read for them.
 */
const LIKELY_MISSING_PING_SUBCOMMANDS = ["list", "ls", "status", "show", "get", "cat", "view", "read"];
function refuseLikelyMissingPingSubcommand(
  message: string[],
  rawArgs: string[],
  options: { kind?: string; channel?: string; link?: string; todo?: string; agent?: string } = {}
): void {
  const afterPing = rawArgs[rawArgs.indexOf("ping", 2) + 1];
  if (afterPing === "send" || afterPing === "--") return;
  const word = message[0];
  if (word === undefined || !LIKELY_MISSING_PING_SUBCOMMANDS.includes(word.toLowerCase())) return;
  const quote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`; // POSIX single quotes: no $ or backtick expansion
  // Carry the options the user typed (kind defaults to fyi, so only a non-default one was typed) into the suggested command.
  const carried = [
    options.channel ? `--channel ${quote(options.channel)}` : "",
    options.kind && options.kind !== "fyi" ? `--kind ${quote(options.kind)}` : "",
    options.link ? `--link ${quote(options.link)}` : "",
    options.todo ? `--todo ${quote(options.todo)}` : "",
    options.agent ? `--agent ${quote(options.agent)}` : ""
  ].filter(Boolean);
  const suggested = ["arcadia ping send", ...carried, "--", quote(message.join(" "))].join(" ");
  throw usageError(`"${word}" is not an arcadia ping subcommand (send, pending, sent). To ping the message itself, run: ${suggested}`);
}

function addJsonOption(command: Command): Command {
  return command.option("--json", "Emit machine-readable JSON output");
}

function defaultWorkspace(): string {
  return undefined as unknown as string;
}

/** A convenient capture stays Project-scoped; Arcadia-wide guidance is explicit. */
function resolveLessonScope(explicitScope: string | undefined): string {
  if (explicitScope) return explicitScope;
  const root = enclosingProjectRoot();
  if (!root) {
    throw validationError("No invoking Project was found; pass --scope arcadia or --scope project:<slug>.", {});
  }
  const projectFile = path.join(root, "PROJECT.md");
  const { doc, errors } = parseDoc("PROJECT.md", projectFile, readFileSync(projectFile, "utf8"));
  if (errors.length || doc?.type !== "project") throw validationError("Invoking PROJECT.md could not be parsed as a managed Project; pass an explicit lesson scope.", { projectFile, errors });
  return `project:${doc.slug}`;
}

function readContainedLessonFile(file: string): string {
  const projectRoot = enclosingProjectRoot();
  if (!projectRoot) throw validationError("Notes files require an invoking Project repository.", { file });
  const root = realpathSync(projectRoot);
  const candidate = resolveInvocationPath(file);
  if (lstatSync(candidate).isSymbolicLink()) throw validationError("Lesson file symlinks are refused for cache maintenance.", { file });
  const actual = realpathSync(candidate);
  if (actual !== root && !actual.startsWith(`${root}${path.sep}`)) throw validationError("Lesson file must stay inside the invoking repository.", { file });
  return readFileSync(actual, "utf8");
}

function readContainedLessonHistory(file: string): { snapshots: Array<{ revision: string; markdown: string; sourceRef: string }>; shallow: boolean; unavailableRevisions: string[] } {
  const projectRoot = enclosingProjectRoot();
  if (!projectRoot) throw validationError("Notes history requires an invoking Project repository.", { file });
  const root = realpathSync(projectRoot);
  const candidate = resolveInvocationPath(file);
  if (lstatSync(candidate).isSymbolicLink()) throw validationError("Lesson history file symlinks are refused.", { file });
  const actual = realpathSync(candidate);
  if (actual !== root && !actual.startsWith(`${root}${path.sep}`)) throw validationError("Lesson history file must stay inside the invoking repository.", { file });
  const relative = path.relative(root, actual);
  const revisions = spawnSync("git", ["log", "--format=%H", "--all", "--full-history", "--", relative], { cwd: root, encoding: "utf8" });
  if (revisions.status !== 0) throw validationError("Git history could not be read for this Notes file.", { file, stderr: revisions.stderr.trim() });
  const unavailableRevisions: string[] = [];
  const snapshots = revisions.stdout.split("\n").filter(Boolean).flatMap((revision) => {
    const shown = spawnSync("git", ["show", `${revision}:${relative}`], { cwd: root, encoding: "utf8" });
    if (shown.status === 0) return [{ revision, markdown: shown.stdout, sourceRef: `git:${revision}:${relative}` }];
    unavailableRevisions.push(revision);
    return [];
  });
  const shallow = spawnSync("git", ["rev-parse", "--is-shallow-repository"], { cwd: root, encoding: "utf8" }).stdout.trim() === "true";
  return { snapshots, shallow, unavailableRevisions };
}

/**
 * Preserve the actual source inode before installing a cache deletion. A new
 * source path is installed only with an exclusive hard link, so a concurrent
 * writer that recreates it wins and its bytes are never overwritten.
 */
export interface LearnCacheCustodyHooks {
  beforeMove?: (source: string) => void;
  afterMove?: (source: string, custody: string) => void;
  captureActual?: (actual: string, custody: string) => void;
  beforeExclusiveInstall?: (source: string, custody: string) => void;
}

export function installLosslessCacheReplacement(workspace: string, file: string, planned: string, replacement: string, scope: string | undefined, hooks: LearnCacheCustodyHooks = {}): void {
  const source = resolveInvocationPath(file);
  const custodyDir = path.join(getWorkspacePaths(workspace).artifacts, "learn-cache-custody");
  mkdirSync(custodyDir, { recursive: true });
  const operation = randomUUID();
  const mode = lstatSync(source).mode & 0o777;
  const custody = path.join(custodyDir, `${operation}.notes.md`);
  const intent = path.join(custodyDir, `${operation}.intent.json`);
  writeFileSync(intent, JSON.stringify({ source, plannedHash: lessonPayloadHash(planned), createdAt: new Date().toISOString() }), { encoding: "utf8", flag: "wx" });
  hooks.beforeMove?.(source);
  try {
    renameSync(source, custody);
  } catch (error) {
    throw validationError("Notes cache could not be moved into durable custody; no cache deletion was written.", { file, custody, error: error instanceof Error ? error.message : String(error) });
  }
  hooks.afterMove?.(source, custody);
  let actual: string;
  try {
    actual = readRegularCustody(custody);
  } catch (error) {
    const rollback = restoreCustodyOnlyIfAbsent(custody, source);
    throw validationError("Moved Notes object is not a regular file; it was not imported and remains in custody.", { file, custody, recovery: custody, rollback, error: error instanceof Error ? error.message : String(error) });
  }
  try {
    if (hooks.captureActual) hooks.captureActual(actual, custody);
    else runLearnImportNotesCommand({ workspace, scope: resolveLessonScope(scope), markdown: actual, sourceRef: `custody:${custody}` });
  } catch (error) {
    const rollback = restoreCustodyOnlyIfAbsent(custody, source);
    throw validationError("Actual Notes bytes were retained in custody but durable capture failed; cache replacement was refused.", { file, custody, rollback, error: error instanceof Error ? error.message : String(error) });
  }
  if (actual !== planned) {
    const rollback = restoreCustodyOnlyIfAbsent(custody, source);
    throw validationError("Notes changed before custody transfer; actual bytes remain in custody and stale replacement was refused.", { file, custody, recovery: custody, rollback });
  }
  const temporary = path.join(path.dirname(source), `.${path.basename(source)}.${operation}.learn-next`);
  try {
    writeFileSync(temporary, replacement, { encoding: "utf8", flag: "wx", mode });
    chmodSync(temporary, mode);
    hooks.beforeExclusiveInstall?.(source, custody);
    linkSync(temporary, source);
    unlinkSync(temporary);
  } catch (error) {
    try { unlinkSync(temporary); } catch {}
    const rollback = restoreCustodyOnlyIfAbsent(custody, source);
    throw validationError("Notes changed concurrently; original bytes remain in custody and the new source was not overwritten.", { file, custody, recovery: custody, rollback, error: error instanceof Error ? error.message : String(error) });
  }
}

function readRegularCustody(custody: string): string {
  // Reject directories, FIFOs and links without opening them: opening a FIFO
  // can block even when it will immediately be rejected.
  if (!lstatSync(custody).isFile()) throw new Error("custody object is not a regular file");
  const descriptor = openSync(custody, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
  try {
    if (!fstatSync(descriptor).isFile()) throw new Error("custody object is not a regular file");
    return readFileSync(descriptor, "utf8");
  } finally {
    closeSync(descriptor);
  }
}

function restoreCustodyOnlyIfAbsent(custody: string, source: string): "restored" | "source-present" | "failed" {
  try {
    linkSync(custody, source);
    return "restored";
  } catch {
    try { lstatSync(source); return "source-present"; } catch { return "failed"; }
  }
}

/**
 * The same two-state distinction `parseEffortOption` makes, for free-text and
 * enum flags that have no validation to do at the CLI layer: undefined means
 * "leave it alone", the literal `none` means "clear it". Value validation stays
 * in the repository so every caller — CLI, Discord bot, future `clarify` — is
 * held to the same vocabulary.
 */
function parseClearableOption(value: string | undefined): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }

  return value === "none" ? null : value;
}

/**
 * Shared by every `--effort` flag. Returns undefined for "leave it alone" and
 * null for the explicit `none`, which is how a size gets cleared back to
 * un-sized — the same two-state distinction the repository update honors.
 */
function parseEffortOption(value: string | undefined): OrientationEffort | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "none" || normalized === "") {
    return null;
  }
  if (!(ORIENTATION_EFFORTS as readonly string[]).includes(normalized)) {
    throw validationError(`Unknown effort "${value}". Expected one of: ${ORIENTATION_EFFORTS.join(", ")}, none.`, {
      effort: value
    });
  }
  return normalized as OrientationEffort;
}

function resolveProjectCreateArguments(
  name: string | undefined,
  projectPath: string | undefined,
  options: { workspace?: string; json?: boolean }
): {
  options: { workspace?: string; json?: boolean };
  commandOptions: { workspace: string; name?: string; path?: string };
} {
  if (!options.workspace && projectPath && isInitializedWorkspacePath(projectPath)) {
    return {
      options: { ...options, workspace: projectPath },
      commandOptions: { ...options, workspace: projectPath, name }
    };
  }

  return {
    options,
    commandOptions: { ...options, workspace: options.workspace as string, name, path: projectPath }
  };
}

function isInitializedWorkspacePath(candidate: string): boolean {
  return existsSync(getWorkspacePaths(candidate).configFile);
}

function normalizeSemanticOptions<TOptions extends {
  goal?: string;
  outcome?: string;
  classification?: string;
  responsibility?: string;
}>(options: TOptions): Omit<TOptions, "outcome" | "responsibility"> & {
  goal?: string;
  classification: string;
} {
  const normalized = normalizeResponsibilityOption(normalizeOutcomeOption(options), { required: true });
  return {
    ...normalized,
    classification: normalized.classification as string
  } as Omit<TOptions, "outcome" | "responsibility"> & {
    goal?: string;
    classification: string;
  };
}

function normalizeOutcomeOption<TOptions extends { goal?: string; outcome?: string }>(
  options: TOptions
): Omit<TOptions, "outcome"> & { goal?: string } {
  if (options.goal !== undefined && options.outcome !== undefined) {
    throw validationError("Use only one of --goal or --outcome.", {
      legacy: "--goal",
      canonical: "--outcome"
    });
  }

  const { outcome: _outcome, ...rest } = options;
  return {
    ...rest,
    goal: options.goal ?? options.outcome
  };
}

function normalizeResponsibilityOption<TOptions extends { classification?: string; responsibility?: string }>(
  options: TOptions,
  settings: { required?: boolean } = {}
): Omit<TOptions, "responsibility"> & { classification?: string } {
  if (options.classification !== undefined && options.responsibility !== undefined) {
    throw validationError("Use only one of --classification or --responsibility.", {
      legacy: "--classification",
      canonical: "--responsibility"
    });
  }

  const { responsibility: _responsibility, ...rest } = options;
  const classification = options.classification ?? options.responsibility;
  if (settings.required && classification === undefined) {
    throw validationError("Responsibility is required.", {
      options: ["--responsibility", "--classification"]
    });
  }

  return {
    ...rest,
    classification
  };
}

function surfaceConditionFromOptions(options: {
  surfaceDate?: string;
  surfaceDependency?: string;
  dependencyStatus?: string;
  surfacePredicate?: string;
}): BackBurnerSurfaceCondition | undefined {
  const selected = [options.surfaceDate, options.surfaceDependency, options.surfacePredicate].filter(
    (value) => value !== undefined
  );
  if (selected.length > 1) {
    throw validationError("Use only one Back Burner surface condition.", {
      options: ["--surface-date", "--surface-dependency", "--surface-predicate"]
    });
  }
  if (options.surfaceDate) return { kind: "date", date: options.surfaceDate };
  if (options.surfaceDependency) {
    const status = options.dependencyStatus ?? "done";
    if (!(["open", "in_progress", "done", "blocked"] as const).includes(status as "open")) {
      throw validationError("Dependency status must be one of: open, in_progress, done, blocked.", { status });
    }
    return { kind: "dependency", workItemId: options.surfaceDependency, status: status as "open" | "in_progress" | "done" | "blocked" };
  }
  if (options.surfacePredicate) return { kind: "predicate", name: options.surfacePredicate };
  return undefined;
}

function parseFiredFilter(value: string | undefined): boolean | undefined {
  if (value === undefined || value === "all") return undefined;
  if (value === "yes") return true;
  if (value === "no") return false;
  throw validationError("Fired filter must be one of: yes, no, all.", { fired: value });
}

function parseBackBurnerGroup(value: string | undefined): "fired" | "project" | "tag" | "none" | undefined {
  if (value === undefined) return undefined;
  if ((["fired", "project", "tag", "none"] as const).includes(value as "fired")) {
    return value as "fired" | "project" | "tag" | "none";
  }
  throw validationError("Back Burner group must be one of: fired, project, tag, none.", { groupBy: value });
}

async function runCliAction<TData>(
  command: string,
  options: { workspace?: string; json?: boolean },
  action: () => CommandSuccess<TData> | Promise<CommandSuccess<TData>>,
  renderHuman: HumanRenderer<TData>
): Promise<void> {
  const context = { json: Boolean(options.json) };
  const startedAt = Date.now();
  // Decided before anything resolves a workspace: an exempt command reads no
  // workspace state, and recording it would resolve one just for the row,
  // which with nothing inline is the live default (src/workspace/experimentGuard.ts).
  const key = invokedCommandKey ?? command.replaceAll(".", " ");
  invokedCommandKey = null;
  const recordActivity = recordsActivity(key);

  try {
    const response = await action();
    writeSuccess(response, context, renderHuman);
    // Every surface reaches Arcadia through this one function, so recording
    // here is the whole of the interaction log — no per-command wiring, and
    // nothing that can drift out of date as commands are added.
    if (recordActivity) {
      recordCliActivity({
        command,
        workspace: response.workspace ?? options.workspace,
        outcome: "ok",
        durationMs: Date.now() - startedAt,
        data: response.data
      });
    }
  } catch (error) {
    const normalized = normalizeError(error);
    writeFailure(createFailure(command, normalized, options.workspace ? path.resolve(options.workspace) : undefined), context);
    process.exitCode = normalized.exitCode;
    if (recordActivity) {
      recordCliActivity({
        command,
        workspace: options.workspace,
        outcome: "error",
        durationMs: Date.now() - startedAt,
        errorCode: activityErrorCode(error, normalized)
      });
    }
  }
}

function commandNameFromArgv(argv: string[]): string {
  const parts = argv.slice(2).filter((part) => part !== "--json" && !part.startsWith("-"));
  const [first, second] = parts;

  if (first === "audit" && second === "host-preview") return "audit.host-preview";

  if (first === "project" && second === "list") {
    return "project.list";
  }

  if (first === "project" && second === "create") {
    return "project.create";
  }

  if (first === "project" && second === "import") {
    return "project.import";
  }

  if (first === "project" && second === "update") {
    return "project.update";
  }

  if (first === "project" && second === "metadata") {
    return "project.metadata";
  }

  if (first === "project" && second === "setup-context") {
    return "project.setup-context";
  }

  if (first === "inbox" && second === "import") {
    return "inbox.import";
  }

  if (first === "milestone" && ["create", "complete"].includes(second ?? "")) {
    return `milestone.${second}`;
  }

  if (first === "artifact" && ["create", "list", "update", "validate-planning"].includes(second ?? "")) {
    return `artifact.${second}`;
  }

  if (first === "capture") {
    return "capture";
  }

  if (first === "ask") {
    return "ask";
  }

  if (first === "production" && ["status", "preview", "activate", "reactivate-preview", "reactivate", "deactivate", "reset-repair-budget", "runtime-check", "liveness-check", "keeper-heartbeat"].includes(second ?? "")) {
    return `production.${second}`;
  }

  if (first === "schedule" && ["status", "log", "prioritize", "classify", "discover", "reconcile", "resume", "register", "recurring", "enable", "pause", "tick", "retry", "edit"].includes(second ?? "")) {
    return `schedule.${second}`;
  }

  if (first === "back-burner" && ["list", "show", "promote", "archive"].includes(second ?? "")) {
    return `back-burner.${second}`;
  }

  if (first === "operator-task" && ["list", "show", "raise", "evidence", "close", "decline"].includes(second ?? "")) {
    return `operator-task.${second}`;
  }

  if (first === "feedback" && ["record", "list"].includes(second ?? "")) {
    return `feedback.${second}`;
  }

  if (first === "dogfood") {
    if (second === "review") {
      const third = parts[2];
      return ["show", "approve", "reject", "defer"].includes(third ?? "")
        ? `dogfood.review.${third}`
        : "dogfood.review";
    }

    return ["init", "ask", "status"].includes(second ?? "") ? `dogfood.${second}` : "dogfood";
  }

  if (first === "ingress" && second === "process") {
    return "ingress.process";
  }

  if (first === "workflow") {
    if (second === "run-info" && parts[2] === "show") return "workflow.run.show";
    if (["list", "show", "match", "validate", "add", "enable", "disable", "run", "runs"].includes(second ?? "")) {
      return `workflow.${second}`;
    }
    return "workflow";
  }

  if (first === "dashboard" && second === "snapshot") {
    return "dashboard.snapshot";
  }

  if (first === "dashboard" && second === "runs") {
    return "dashboard.runs";
  }

  if (first === "intelligence" && second === "smoke-image") {
    return "intelligence.smoke-image";
  }

  if (first === "intelligence" && second === "smoke-speech") {
    return "intelligence.smoke-speech";
  }

  if (first === "intelligence" && second === "narrate") {
    return "intelligence.narrate";
  }

  if (first === "intelligence" && second === "list-jobs") {
    return "intelligence.list-jobs";
  }

  if (first === "attention") {
    return "attention";
  }

  if (first === "work" && ["list", "update", "done", "plan", "run"].includes(second ?? "")) {
    return `work.${second}`;
  }

  if (first === "run" && second === "show") {
    return "run.show";
  }

  if (first === "gate" && ["complete", "reopen"].includes(second ?? "")) {
    return `gate.${second}`;
  }

  if (first === "report" && second === "status") {
    return "report.status";
  }

  if (first === "memory" && second === "sync") {
    return "memory.sync";
  }

  if (first === "review" && ["show", "approve", "reject", "defer", "weekly"].includes(second ?? "")) {
    return `review.${second}`;
  }

  if (first === "review") {
    return "review";
  }

  return first ?? "unknown";
}

function workspaceFromArgv(argv: string[]): string | undefined {
  const index = argv.indexOf("--workspace");
  if (index === -1 || !argv[index + 1]) {
    return undefined;
  }

  return path.resolve(argv[index + 1]);
}

function reviewOptionsFromArgv<TOptions extends { workspace?: string; json?: boolean }>(
  options: TOptions
): TOptions & { workspace: string; json: boolean } {
  return {
    ...options,
    workspace: workspaceFromArgv(process.argv) ?? options.workspace ?? defaultWorkspace(),
    json: Boolean(options.json) || wantsJson(process.argv)
  };
}

function jsonOptionsFromArgv<TOptions extends { json?: boolean }>(options: TOptions): TOptions & { json: boolean } {
  return {
    ...options,
    json: Boolean(options.json) || wantsJson(process.argv)
  };
}

function collectValues(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

function renderConfigDefaultWorkspaceSuccess(response: CommandSuccess<ConfigDefaultWorkspaceData>): string[] {
  return [
    `Default workspace: ${response.data.defaultWorkspace ?? "Not configured"}`,
    `Config: ${response.data.configPath}`
  ];
}

function renderWorkspaceResolveSuccess(response: CommandSuccess<WorkspaceResolveData>): string[] {
  return [
    `Source: ${response.data.source}`,
    `Workspace: ${response.data.workspacePath ?? "Not resolved"}`,
    ...(response.data.detail ? [`Detail: ${response.data.detail}`] : []),
    ...(response.data.warning ? [`Warning: ${response.data.warning}`] : []),
    ...(response.data.experiment ? ["Experiment workspace: yes (address it inline only; never export or make it the default)"] : []),
    // Printed only while the mode is on, so the default output is unchanged.
    ...(response.data.inlineWorkspaceRequired ? [`Inline workspace required: on (${REQUIRE_INLINE_WORKSPACE_VARIABLE})`] : []),
    ...(response.data.refused
      ? [`Refused fallback: ${response.data.refused.source} ${response.data.refused.workspacePath ?? ""}`.trimEnd(), `Fix: ${response.data.refused.remedy}`]
      : [])
  ];
}

function runSessionTitleCommand(options: { kind: string; state: string; relation: string; workstream?: string; plan?: string; action?: string; detail: string[] }) {
  const oneOf = <T extends string>(name: string, value: string, allowed: readonly T[]): T => {
    if ((allowed as readonly string[]).includes(value)) return value as T;
    throw validationError(`--${name} must be one of: ${allowed.join(", ")}.`, { [name]: value });
  };
  const title = formatSessionTitle({
    kind: oneOf<SessionTitleKind>("kind", options.kind, SESSION_TITLE_KINDS),
    state: oneOf<SessionTitleState>("state", options.state, SESSION_TITLE_STATES),
    relation: oneOf<SessionTitleRelation>("relation", options.relation, SESSION_TITLE_RELATIONS),
    workstream: options.workstream ?? null,
    plan: options.plan ?? null,
    action: options.action ?? null,
    details: options.detail
  });
  return { ok: true as const, command: "session.title", data: { title }, artifacts: [], warnings: [] };
}
