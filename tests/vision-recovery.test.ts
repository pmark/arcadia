/**
 * Vision recovery (src/ask/visionRecovery.ts, `agent-ask vision`): the
 * read path back to the operator's vision and the 14 intentions recorded in
 * two Agent Asks and one lesson. Synthetic fixtures only, shaped like the
 * real records (18 flow criteria, 6 board criteria): no live workspace.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { recoverVision, INTENTION_IDS, type VisionRecoveryInput } from "../src/ask/visionRecovery.js";
import { listUnsettledAgentAskProposals, readAgentAskRecord, insertSettlementRow, type AgentAskSettlementReceipt } from "../src/ask/settlement.js";
import { recordSupersession } from "../src/ask/supersession.js";
import { runAgentAskPreviewCommand, runAgentAskVisionCommand } from "../src/commands/agentAsk.js";
import { withDatabase, withReadOnlyDatabase } from "../src/db/connection.js";
import { upsertProject } from "../src/db/repositories.js";
import { captureLesson, correctLesson } from "../src/learning/lessons.js";
import { ArcadiaError } from "../src/cli/errors.js";
import { initWorkspace } from "../src/workspace/initWorkspace.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

const VISION = "Vision for Demo: keep the operator in flow by reducing interruptions during focus.";
const PRIVATE = "PRIVATE-CONVERSATION-7f3a";

/** The flow Ask's 18 criteria: 4 framing, 14 intentions in milestone groups, a promise on the first of each. */
function flowCriteria(overrides: Partial<Record<string, string>> = {}): string[] {
  const groups: Array<[string, string, string[]]> = [
    ["M1", "I can safely concentrate.", ["F02", "F01", "F05"]],
    ["M2", "I can leave and pick up the thread.", ["F07", "F08", "F12"]],
    ["M3", "My time belongs to me.", ["F06", "F09", "F13"]],
    ["M4", "I can choose what deserves my attention.", ["F03", "F04", "F14"]],
    ["M5", "Work delivers the intended benefit.", ["F10", "F11"]]
  ];
  const intentions = groups.flatMap(([m, promise, ids]) => ids.map((id, i) =>
    overrides[id] ?? `${m} • ${i === 0 ? `${promise} ` : ""}${id} — Name of ${id}. Recommend ${id} plainly. Test ${id} with a rehearsal.`));
  return [
    "Stewardship — Rowan retrieves this Ask and compares F01–F14.",
    "Continuity — Reconcile all 14 IDs at each Milestone review.",
    "Celebration — Show one before/after story with evidence.",
    ...intentions,
    "Evaluation — With consent, compare a baseline and trial."
  ];
}

function boardCriteria(): string[] {
  return [
    "First design pass — compare with the existing Focus Board.",
    "One image, one observed benefit, one next proof.",
    "M0 Nothing is lost — 14/14 recommendation criteria recovered.",
    "M1 I can concentrate without worrying — F01 F02 F05. Replay a focus block.",
    "M2 I can walk away — F07 F08 F12. Compare returns. M3 My time belongs to me — F06 F09 F13. Show days. M4 I am working on what matters — F03 F04 F14. Show blocks. M5 My work improves my circumstances — F10 F11. Compare harm.",
    "Check periods, denominators and consent behind every mark."
  ];
}

function ask(requestId: string, project: string, desired: string, acceptance: string[]): string {
  return [
    `# ${PRIVATE}: words said in the private conversation, never part of the Ask`,
    "agent_ask: v1", `request_id: ${requestId}`, `project: ${project}`, "intent: proposal",
    `desired_result: ${JSON.stringify(desired)}`,
    `rationale: ${JSON.stringify("Assistant proposals, not operator decisions.")}`,
    "acceptance:", ...acceptance.map((line) => `  - ${JSON.stringify(line)}`),
    "dependencies: []", "references: []", "requested_authority: propose", ""
  ].join("\n");
}

interface Fixture { workspace: string; input: VisionRecoveryInput }

function fixture(opts: { flow?: string[]; flowProject?: string; lessonScope?: string; skipFlow?: boolean; skipLesson?: boolean } = {}): Fixture {
  const root = mkdtempSync(path.join(tmpdir(), "arcadia-vision-recovery-"));
  roots.push(root);
  const workspace = path.join(root, "workspace");
  initWorkspace(workspace);
  let lessonId = "lesson_absent";
  withDatabase(workspace, (db) => {
    for (const name of ["Demo", "Other"]) {
      upsertProject(db, { name, mission: "Fixture.", goal: "Fixture.", status: "active", currentMilestone: "M0", nextAction: "Keep going.", workClassification: "agent" });
    }
    if (!opts.skipLesson) {
      lessonId = captureLesson(db, { text: VISION, scope: opts.lessonScope ?? "project:demo", evidence: [`${PRIVATE} quoted from chat`] }).lesson.id;
    }
  });
  const flowId = "flow-vision-fixture-1";
  const boardId = "board-vision-fixture-1";
  let flowProposal = "agentask_absent";
  if (!opts.skipFlow) {
    flowProposal = runAgentAskPreviewCommand({ workspace, request: ask(flowId, opts.flowProject ?? "demo", `Protect flow. Operator vision verbatim — “${VISION}”`, opts.flow ?? flowCriteria()) }).data.proposal.id;
  }
  const boardProposal = runAgentAskPreviewCommand({ workspace, request: ask(boardId, "demo", `Vision board for ${flowId}.`, boardCriteria()) }).data.proposal.id;
  return { workspace, input: { project: "demo", flow: { requestId: flowId, proposalId: flowProposal }, board: { requestId: boardId, proposalId: boardProposal }, lessonId } };
}

const read = (f: Fixture) => withReadOnlyDatabase(f.workspace, (db) => recoverVision(db, f.input));

/** Every row of every table, for proving a read changed nothing. */
function snapshot(workspace: string): string {
  return withReadOnlyDatabase(workspace, (db) => {
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    return JSON.stringify(tables.map((t) => [t, db.prepare(`SELECT * FROM "${t}"`).all()]));
  });
}

function cliInput(f: Fixture) {
  return { workspace: f.workspace, project: f.input.project, flowRequest: f.input.flow.requestId, flowProposal: f.input.flow.proposalId, boardRequest: f.input.board.requestId, boardProposal: f.input.board.proposalId, lesson: f.input.lessonId };
}

describe("vision recovery", () => {
  it("recovers the exact vision, 18 + 6 criteria and F01–F14 exactly once with recommendation, motivation and test", () => {
    const f = fixture();
    const r = read(f);
    expect(r.status).toBe("complete");
    expect(r.problems).toEqual([]);
    expect(r.vision).toMatchObject({ text: VISION, version: 1, lastKnown: false });
    expect(r.sources.flow).toMatchObject({ status: "found", criteriaCount: 18, readFrom: { requestId: f.input.flow.requestId, proposalId: f.input.flow.proposalId } });
    expect(r.sources.board).toMatchObject({ status: "found", criteriaCount: 6 });
    expect(r.framing.map((x) => x.name)).toEqual(["Stewardship", "Continuity", "Celebration", "Evaluation"]);
    expect(r.intentions.map((it) => it.id)).toEqual(INTENTION_IDS);
    expect(r.framing.length + r.intentions.length).toBe(18);
    expect(r.landmarks.map((l) => l.id)).toEqual(["M0", "M1", "M2", "M3", "M4", "M5"]);
    expect(r.landmarks.map((l) => l.boardCriterionIndex).concat(r.boardGuidance.map((g) => g.criterionIndex)).sort()).toEqual([0, 1, 2, 3, 4, 4, 4, 4, 5]);

    const f01 = r.intentions.find((it) => it.id === "F01")!;
    // F01 names only its milestone; its promise is inherited from F02's criterion.
    expect(f01).toMatchObject({
      milestone: "M1",
      name: "Name of F01.",
      motivation: "I can safely concentrate.",
      recommendation: "Name of F01. Recommend F01 plainly. Test F01 with a rehearsal.",
      original: "M1 • F01 — Name of F01. Recommend F01 plainly. Test F01 with a rehearsal.",
      test: "M1 I can concentrate without worrying — F01 F02 F05. Replay a focus block.",
      boardLandmark: "M1",
      source: { requestId: f.input.flow.requestId, proposalId: f.input.flow.proposalId, lessonId: f.input.lessonId }
    });
    expect(r.intentions.find((it) => it.id === "F12")!.test).toBe("M2 I can walk away — F07 F08 F12. Compare returns.");
    // Both ways: every landmark ID is an intention of that milestone, every intention sits on its landmark.
    for (const l of r.landmarks) for (const id of l.intentionIds) expect(r.intentions.find((it) => it.id === id)!.milestone).toBe(l.id);
    expect(r.landmarks.flatMap((l) => l.intentionIds).sort()).toEqual(INTENTION_IDS);
  });

  it("reads without changing any queue or record, and answers the same after a restart", () => {
    const f = fixture();
    const before = snapshot(f.workspace);
    const first = runAgentAskVisionCommand(cliInput(f));
    const again = read(f); // a fresh connection: what a restarted session sees
    expect(snapshot(f.workspace)).toBe(before);
    expect(first.data).toEqual(again);
    expect(first.data.readOnly).toBe(true);
  });

  it("never exposes private conversation text or lesson evidence", () => {
    const f = fixture();
    // The private words really are in the workspace (raw capture, lesson evidence)...
    expect(snapshot(f.workspace)).toContain(PRIVATE);
    // ...and never in what the read returns.
    expect(JSON.stringify(read(f))).not.toContain(PRIVATE);
  });

  it("keeps links after settlement: the pending list drops the Ask, the recovery still reads it", () => {
    const f = fixture();
    withDatabase(f.workspace, (db) => {
      const receipt = { id: "agentasksettlement_fixture", disposition: "accepted", queuePosition: null, nextActionKey: null } as unknown as AgentAskSettlementReceipt;
      insertSettlementRow(db, receipt, { proposalId: f.input.flow.proposalId, settlementRequestId: "settle-flow-fixture", operation: {}, previewFingerprint: "x", effects: [], queueActionKey: null, projectSlug: "demo", now: "2026-12-17T21:00:00.000Z" });
      expect(listUnsettledAgentAskProposals(db).map((p) => p.requestId)).not.toContain(f.input.flow.requestId);
    });
    const r = read(f);
    expect(r.status).toBe("complete");
    expect(r.sources.flow.settlement).toMatchObject({ id: "agentasksettlement_fixture", disposition: "accepted" });
    expect(r.intentions).toHaveLength(14);

    // A readable replacement must not inherit the original Ask's acceptance.
    const successor = "flow-vision-unsettled";
    runAgentAskPreviewCommand({ workspace: f.workspace, request: ask(successor, "demo", `Protect flow. Operator vision verbatim — “${VISION}”`, flowCriteria()) });
    withDatabase(f.workspace, (db) => recordSupersession(db, {
      oldAskRequestId: f.input.flow.requestId, newAskRequestId: successor, targetType: "agent_ask",
      projectId: null, oldKind: "idea", oldRecordId: null, newKind: "idea", newRecordId: null,
      oldDisposition: "unchanged", source: "fixture", actor: null
    }));
    const replacement = read(f);
    expect(replacement.status).toBe("complete");
    expect(replacement.sources.flow.readFrom?.requestId).toBe(successor);
    expect(replacement.sources.flow.settlement).toBeNull();
  });

  it("follows an amendment (supersession) to the newer Ask and keeps the original recorded", () => {
    const f = fixture();
    const amended = flowCriteria({ F05: "M1 • F05 — Name of F05. Amended recommendation for F05." });
    runAgentAskPreviewCommand({ workspace: f.workspace, request: ask("flow-vision-fixture-2", "demo", `Protect flow. Operator vision verbatim — “${VISION}”`, amended) });
    withDatabase(f.workspace, (db) => recordSupersession(db, { oldAskRequestId: f.input.flow.requestId, newAskRequestId: "flow-vision-fixture-2", targetType: "agent_ask", projectId: null, oldKind: "idea", oldRecordId: null, newKind: "idea", newRecordId: null, oldDisposition: "unchanged", source: "fixture", actor: null }));
    const r = read(f);
    expect(r.status).toBe("complete");
    expect(r.sources.flow.readFrom?.requestId).toBe("flow-vision-fixture-2");
    expect(r.sources.flow.supersededBy).toMatchObject([{ requestId: "flow-vision-fixture-2", recovered: true }]);
    expect(r.intentions.find((it) => it.id === "F05")!.recommendation).toBe("Name of F05. Amended recommendation for F05.");
    // The original words stay readable.
    const original = withReadOnlyDatabase(f.workspace, (db) => readAgentAskRecord(db, f.input.flow.requestId));
    expect(original?.proposal?.normalized.acceptance).toContain("M1 • F05 — Name of F05. Recommend F05 plainly. Test F05 with a rehearsal.");
  });

  it("keeps the last known source when a successor is missing, and says so", () => {
    const f = fixture();
    withDatabase(f.workspace, (db) => recordSupersession(db, { oldAskRequestId: f.input.flow.requestId, newAskRequestId: "flow-vision-never-recorded", targetType: "agent_ask", projectId: null, oldKind: "idea", oldRecordId: null, newKind: "idea", newRecordId: null, oldDisposition: "unchanged", source: "fixture", actor: null }));
    const r = read(f);
    expect(r.status).toBe("incomplete");
    expect(r.problems.map((p) => p.code)).toEqual(["successor-missing"]);
    expect(r.sources.flow.readFrom?.requestId).toBe(f.input.flow.requestId);
    expect(r.intentions).toHaveLength(14);
  });

  it("keeps the original vision through an amended lesson, and the last known words through a retraction", () => {
    const f = fixture();
    withDatabase(f.workspace, (db) => correctLesson(db, f.input.lessonId, { text: `${VISION} Amended.`, scope: "project:demo" }));
    const amended = read(f);
    expect(amended.status).toBe("complete");
    expect(amended.vision).toMatchObject({ text: `${VISION} Amended.`, version: 2, lastKnown: false });
    expect(amended.vision!.versions.map((v) => [v.version, v.text, v.freshness])).toEqual([[1, VISION, "superseded"], [2, `${VISION} Amended.`, "current"]]);

    withDatabase(f.workspace, (db) => correctLesson(db, f.input.lessonId, { text: "Withdrawn.", scope: "project:demo" }, true));
    const retracted = read(f);
    expect(retracted.status).toBe("incomplete");
    expect(retracted.problems.map((p) => p.code)).toEqual(["vision-retracted"]);
    // A retraction retracts the version it replaces too; the last words never retracted are the original.
    expect(retracted.vision).toMatchObject({ text: VISION, version: 1, lastKnown: true });
    expect(retracted.vision!.versions).toHaveLength(3);
  });

  it("fails visibly on missing evidence: the CLI exits with every problem and the partial recovery", () => {
    const f = fixture({ skipFlow: true, skipLesson: true });
    const before = snapshot(f.workspace);
    let error: unknown;
    try { runAgentAskVisionCommand(cliInput(f)); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(ArcadiaError);
    const details = (error as ArcadiaError).details as { problems: Array<{ code: string }>; recovery: { status: string; landmarks: unknown[] } };
    expect(details.problems.map((p) => p.code)).toEqual(["missing-source", "missing-vision"]);
    // The board that is there is still recovered.
    expect(details.recovery.landmarks).toHaveLength(6);
    expect(snapshot(f.workspace)).toBe(before);
  });

  it("reports a duplicate intention and keeps only its first occurrence as primary", () => {
    const criteria = flowCriteria();
    criteria[criteria.indexOf(criteria.find((c) => c.includes("F09 —"))!)] = "M3 • F02 — A second F02.";
    const r = read(fixture({ flow: criteria }));
    expect(r.status).toBe("incomplete");
    expect(r.problems.map((p) => p.code).sort()).toEqual(["duplicate-intention", "landmark-mismatch", "missing-intention"]);
    expect(r.intentions.filter((it) => it.id === "F02")).toHaveLength(1);
    expect(r.intentions.find((it) => it.id === "F02")!.milestone).toBe("M1");
  });

  it("reports an inaccessible record without guessing at its content", () => {
    const f = fixture();
    withDatabase(f.workspace, (db) => db.prepare("UPDATE agent_ask_proposals SET proposal_json = '{not json' WHERE id = ?").run(f.input.flow.proposalId));
    const r = read(f);
    expect(r.sources.flow.status).toBe("unreadable");
    expect(r.problems.map((p) => p.code)).toEqual(["unreadable-source"]);
    expect(r.intentions).toEqual([]);
  });

  it("withholds another Project's Ask and lesson: named, never quoted", () => {
    const f = fixture({ flowProject: "other", lessonScope: "project:other" });
    const r = read(f);
    expect(r.status).toBe("incomplete");
    expect(r.problems.map((p) => p.code).sort()).toEqual(["cross-project-source", "cross-project-vision"]);
    expect(r.sources.flow.status).toBe("cross-project");
    expect(r.vision).toBeNull();
    const text = JSON.stringify(r);
    expect(text).not.toContain(VISION);
    expect(text).not.toContain("Recommend F01");
  });
});
