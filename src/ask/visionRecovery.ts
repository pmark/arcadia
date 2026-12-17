/**
 * Vision recovery: a project-scoped, read-only path back to the operator's
 * vision and the 14 intentions (F01–F14) that two recorded Agent Asks carry.
 *
 * - Sources are the stored records, never a pending summary: the Ask
 *   proposals (with their settlement, if any, via `readAgentAskRecord`), the
 *   supersession links between Asks, and the vision lesson with every
 *   version. A settled, restarted or superseded Ask still answers.
 * - Exact words. The vision, each intention's recommendation, its milestone
 *   promise (motivation) and the board's milestone demonstration (test) are
 *   quoted verbatim from the records. Nothing is summarized or inferred.
 * - Visible failure. A missing, unreadable, duplicate or other-Project record
 *   becomes a typed problem and `status: "incomplete"`; the last known source
 *   stays in the result. Another Project's record is named, never quoted.
 * - Private text stays private. Capture envelopes (the raw conversation) and
 *   lesson evidence are never read.
 * - Read-only. It runs SELECTs only; the CLI opens the database read-only.
 */
import type Database from "better-sqlite3";
import type { AgentAskProposal } from "./agentAsk.js";
import { readAgentAskRecord, type AgentAskRecord } from "./settlement.js";

/** The recorded sources of the Arcadia Vision Board (Plan "Arcadia Vision Board · Nothing is lost"). */
export const ARCADIA_VISION_SOURCES = {
  project: "arcadia",
  flow: { requestId: "operator-flow-vision-20261217", proposalId: "agentask_8a9c8641d2cd4dd0ff" },
  board: { requestId: "iris-vision-board-20261217", proposalId: "agentask_f7b14e352eedf90114" },
  lessonId: "lesson_79e1652676ed3a54684b"
} as const;

export const INTENTION_IDS = Array.from({ length: 14 }, (_, i) => `F${String(i + 1).padStart(2, "0")}`);
export const LANDMARK_IDS = ["M0", "M1", "M2", "M3", "M4", "M5"] as const;
/** The flow Ask: 14 intentions and four framing criteria. The board Ask: six criteria. */
export const EXPECTED_CRITERIA = { flow: 18, board: 6 } as const;
const FRAMING = ["Stewardship", "Continuity", "Celebration", "Evaluation"] as const;

export interface VisionSourceRef { requestId: string; proposalId: string }
export interface VisionRecoveryInput {
  project: string;
  flow: VisionSourceRef;
  board: VisionSourceRef;
  lessonId: string;
}

export type VisionProblemCode =
  | "missing-source"
  | "unreadable-source"
  | "cross-project-source"
  | "source-mismatch"
  | "successor-missing"
  | "criteria-count"
  | "unclassified-criterion"
  | "missing-intention"
  | "duplicate-intention"
  | "missing-landmark"
  | "landmark-mismatch"
  | "missing-vision"
  | "cross-project-vision"
  | "vision-retracted"
  | "vision-quote-mismatch";

export interface VisionProblem { code: VisionProblemCode; message: string; ref?: string }

export interface VisionSourceRecord {
  role: "flow" | "board";
  /** What was asked for. */
  requested: VisionSourceRef;
  status: "found" | "missing" | "unreadable" | "cross-project";
  /** The record the content was read from: the newest readable one in the supersession chain, else the requested one. */
  readFrom: { requestId: string; proposalId: string; fingerprint: string; createdAt: string } | null;
  criteriaCount: number | null;
  settlement: AgentAskRecord["settlement"];
  /** Supersession links out of the requested Ask, oldest first, each with whether its successor was readable. */
  supersededBy: Array<{ requestId: string; createdAt: string; source: string; recovered: boolean }>;
}

export interface VisionLessonVersion { id: string; version: number; text: string; freshness: string; provenance: string; createdAt: string; supersedes: string | null }
export interface RecoveredVision {
  lessonId: string;
  scope: string;
  /** The words in force: the current version, or the last known non-retracted one. */
  text: string;
  version: number;
  freshness: string;
  /** True when `text` is not the lesson's current version (it was retracted). */
  lastKnown: boolean;
  /** Every version, oldest first: an amendment never erases the original. */
  versions: VisionLessonVersion[];
}

export interface RecoveredIntention {
  id: string;
  /** The first sentence after the ID, verbatim. */
  name: string;
  milestone: string;
  /** The milestone's human promise from the flow Ask, verbatim (inherited from the first criterion that states it). */
  motivation: string | null;
  /** The intention's recommendation, verbatim: the criterion text after "Fnn — ". */
  recommendation: string;
  /** The board's demonstration for the intention's landmark, verbatim, or null when the board doesn't list it. */
  test: string | null;
  /** The whole criterion exactly as recorded. */
  original: string;
  criterionIndex: number;
  source: { requestId: string; proposalId: string; lessonId: string };
  boardLandmark: string | null;
}

export interface RecoveredLandmark {
  id: string;
  /** The human experience, verbatim from the board. */
  title: string;
  /** The board's text for this landmark, verbatim. */
  demonstration: string;
  intentionIds: string[];
  /** The flow Ask's promise for the same milestone, when it states one. */
  flowPromise: string | null;
  boardCriterionIndex: number;
}

export interface VisionRecovery {
  kind: "vision-recovery";
  project: string;
  status: "complete" | "incomplete";
  vision: RecoveredVision | null;
  sources: { flow: VisionSourceRecord; board: VisionSourceRecord };
  framing: Array<{ name: string; text: string; criterionIndex: number }>;
  intentions: RecoveredIntention[];
  landmarks: RecoveredLandmark[];
  /** Board criteria that carry no landmark (design direction, checks), verbatim. */
  boardGuidance: Array<{ text: string; criterionIndex: number }>;
  problems: VisionProblem[];
  readOnly: true;
}

const INTENTION = /^(?:(M[0-5])\s*•\s*(?:((?:(?!F\d{2}\s*—).)+?[.!?])\s+)?)?(F\d{2})\s*—\s*([\s\S]+)$/u;
const FRAMED = new RegExp(`^(${FRAMING.join("|")})\\s*—\\s*`, "u");
const LANDMARK = /\b(M[0-5]) ([^—]+?) — ((?:F\d{2}[ .]*)*)/gu;

function firstSentence(text: string): string {
  const match = /^(.+?[.!?])(\s|$)/su.exec(text);
  return (match ? match[1] : text).trim();
}

function lessonScopeAllowed(scope: string, project: string): boolean {
  return scope === `project:${project}` || (project === "arcadia" && scope === "arcadia");
}

function supersessionsFrom(db: Database.Database, requestId: string): Array<{ new_ask_request_id: string; created_at: string; source: string }> {
  const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ask_supersessions'").get();
  if (!table) return [];
  return db.prepare("SELECT new_ask_request_id, created_at, source FROM ask_supersessions WHERE old_ask_request_id = ? ORDER BY created_at, id")
    .all(requestId) as Array<{ new_ask_request_id: string; created_at: string; source: string }>;
}

/**
 * Resolves one source Ask: the requested record, then the newest readable
 * successor along its supersession links (cycle-safe). A successor that can't
 * be read leaves the last readable record in force and reports why.
 */
function readSource(
  db: Database.Database,
  role: "flow" | "board",
  requested: VisionSourceRef,
  project: string,
  problems: VisionProblem[]
): { record: VisionSourceRecord; proposal: AgentAskProposal | null } {
  const base: VisionSourceRecord = { role, requested, status: "missing", readFrom: null, criteriaCount: null, settlement: null, supersededBy: [] };
  const byProposal = readAgentAskRecord(db, requested.proposalId);
  const byRequest = readAgentAskRecord(db, requested.requestId);
  const found = byProposal ?? byRequest;
  if (!found) {
    problems.push({ code: "missing-source", ref: requested.requestId, message: `The ${role} Ask ${requested.requestId} (${requested.proposalId}) is not recorded in this workspace.` });
    return { record: base, proposal: null };
  }
  if (byProposal && byRequest && byProposal.id !== byRequest.id) {
    problems.push({ code: "source-mismatch", ref: requested.requestId, message: `${requested.proposalId} and ${requested.requestId} name different records; read ${byProposal.id}.` });
  } else if (found.requestId !== requested.requestId || found.id !== requested.proposalId) {
    problems.push({ code: "source-mismatch", ref: requested.requestId, message: `Expected ${requested.requestId} as ${requested.proposalId}; the record is ${found.requestId} as ${found.id}.` });
  }
  const record: VisionSourceRecord = { ...base, settlement: found.settlement };
  if (found.projectRef !== project) {
    // Named, never quoted: another Project's words don't cross into this one.
    problems.push({ code: "cross-project-source", ref: found.requestId, message: `The ${role} Ask ${found.requestId} belongs to Project ${found.projectRef}, not ${project}; its content is withheld.` });
    return { record: { ...record, status: "cross-project" }, proposal: null };
  }
  if (!found.proposal) {
    problems.push({ code: "unreadable-source", ref: found.requestId, message: `The ${role} Ask ${found.requestId} is recorded but its stored proposal can't be read.` });
    return { record: { ...record, status: "unreadable" }, proposal: null };
  }
  let current = found;
  const seen = new Set([found.requestId]);
  for (;;) {
    const links = supersessionsFrom(db, current.requestId);
    const next = links.at(-1);
    if (!next || seen.has(next.new_ask_request_id)) break;
    seen.add(next.new_ask_request_id);
    const successor = readAgentAskRecord(db, next.new_ask_request_id);
    const usable = successor && successor.projectRef === project && successor.proposal !== null;
    record.supersededBy.push({ requestId: next.new_ask_request_id, createdAt: next.created_at, source: next.source, recovered: Boolean(usable) });
    if (!usable) {
      problems.push({ code: "successor-missing", ref: next.new_ask_request_id, message: `${current.requestId} was superseded by ${next.new_ask_request_id}, which can't be read here${successor && successor.projectRef !== project ? " (another Project)" : ""}; the last known source ${current.requestId} stays in force.` });
      break;
    }
    current = successor;
  }
  const proposal = current.proposal!;
  return {
    record: {
      ...record,
      status: "found",
      readFrom: { requestId: current.requestId, proposalId: current.id, fingerprint: current.fingerprint, createdAt: current.createdAt },
      criteriaCount: proposal.normalized.acceptance.length,
      settlement: current.settlement ?? found.settlement
    },
    proposal
  };
}

function readVision(db: Database.Database, lessonId: string, project: string, problems: VisionProblem[]): RecoveredVision | null {
  const lesson = db.prepare("SELECT id, scope_key, current_version_id FROM lessons WHERE id = ?").get(lessonId) as { id: string; scope_key: string; current_version_id: string | null } | undefined;
  if (!lesson) {
    problems.push({ code: "missing-vision", ref: lessonId, message: `The vision lesson ${lessonId} is not recorded in this workspace.` });
    return null;
  }
  if (!lessonScopeAllowed(lesson.scope_key, project)) {
    problems.push({ code: "cross-project-vision", ref: lessonId, message: `The vision lesson ${lessonId} is scoped to ${lesson.scope_key}, not project:${project}; its text is withheld.` });
    return null;
  }
  // Text, provenance and freshness only: lesson evidence may quote private conversation and is never read.
  const rows = db.prepare(`SELECT id, version, text, freshness, provenance_kind, created_at, supersedes_version_id
      FROM lesson_versions WHERE lesson_id = ? ORDER BY version ASC`).all(lessonId) as Array<{ id: string; version: number; text: string; freshness: string; provenance_kind: string; created_at: string; supersedes_version_id: string | null }>;
  const versions = rows.map((row): VisionLessonVersion => ({ id: row.id, version: row.version, text: row.text, freshness: row.freshness, provenance: row.provenance_kind, createdAt: row.created_at, supersedes: row.supersedes_version_id }));
  if (versions.length === 0) {
    problems.push({ code: "missing-vision", ref: lessonId, message: `The vision lesson ${lessonId} has no recorded version.` });
    return null;
  }
  const current = versions.find((v) => v.id === lesson.current_version_id) ?? null;
  let inForce = current;
  let lastKnown = false;
  if (!current || current.freshness === "retracted") {
    inForce = [...versions].reverse().find((v) => v.freshness !== "retracted") ?? null;
    lastKnown = true;
    problems.push({ code: "vision-retracted", ref: lessonId, message: inForce ? `The vision lesson ${lessonId} has no current version in force; showing the last known version ${inForce.version}.` : `Every version of the vision lesson ${lessonId} was retracted.` });
  }
  if (!inForce) return { lessonId, scope: lesson.scope_key, text: "", version: 0, freshness: "retracted", lastKnown: true, versions };
  return { lessonId, scope: lesson.scope_key, text: inForce.text, version: inForce.version, freshness: inForce.freshness, lastKnown, versions };
}

function parseLandmarks(board: AgentAskProposal, problems: VisionProblem[]): { landmarks: RecoveredLandmark[]; guidance: VisionRecovery["boardGuidance"] } {
  const landmarks: RecoveredLandmark[] = [];
  const guidance: VisionRecovery["boardGuidance"] = [];
  board.normalized.acceptance.forEach((text, index) => {
    const marks = [...text.matchAll(LANDMARK)];
    if (marks.length === 0) {
      guidance.push({ text, criterionIndex: index });
      return;
    }
    marks.forEach((mark, i) => {
      const end = i + 1 < marks.length ? marks[i + 1].index : text.length;
      const id = mark[1];
      if (landmarks.some((l) => l.id === id)) {
        problems.push({ code: "landmark-mismatch", ref: id, message: `The board names landmark ${id} more than once; the first is kept.` });
        return;
      }
      landmarks.push({
        id,
        title: mark[2].trim(),
        demonstration: text.slice(mark.index, end).trim(),
        intentionIds: [...(mark[3] ?? "").matchAll(/F\d{2}/gu)].map((m) => m[0]),
        flowPromise: null,
        boardCriterionIndex: index
      });
    });
  });
  for (const id of LANDMARK_IDS) {
    if (!landmarks.some((l) => l.id === id)) problems.push({ code: "missing-landmark", ref: id, message: `The board does not name landmark ${id}.` });
  }
  landmarks.sort((a, b) => a.id.localeCompare(b.id));
  return { landmarks, guidance };
}

/** Recovers the vision, the 14 intentions and six landmarks for one Project. SELECTs only. */
export function recoverVision(db: Database.Database, input: VisionRecoveryInput = ARCADIA_VISION_SOURCES): VisionRecovery {
  const problems: VisionProblem[] = [];
  const flow = readSource(db, "flow", input.flow, input.project, problems);
  const board = readSource(db, "board", input.board, input.project, problems);
  const vision = readVision(db, input.lessonId, input.project, problems);

  const framing: VisionRecovery["framing"] = [];
  const intentions: RecoveredIntention[] = [];
  const promises = new Map<string, string>();
  if (flow.proposal) {
    const criteria = flow.proposal.normalized.acceptance;
    if (criteria.length !== EXPECTED_CRITERIA.flow) {
      problems.push({ code: "criteria-count", ref: input.flow.requestId, message: `The flow Ask has ${criteria.length} criteria; ${EXPECTED_CRITERIA.flow} are expected (14 intentions, 4 framing).` });
    }
    const source = { requestId: flow.record.readFrom!.requestId, proposalId: flow.record.readFrom!.proposalId, lessonId: input.lessonId };
    // Promises first, so an intention that only names its milestone inherits the promise stated elsewhere.
    for (const text of criteria) {
      const m = INTENTION.exec(text);
      if (m?.[1] && m[2] && !promises.has(m[1])) promises.set(m[1], m[2]);
    }
    criteria.forEach((text, index) => {
      const framed = FRAMED.exec(text);
      if (framed) {
        framing.push({ name: framed[1], text, criterionIndex: index });
        return;
      }
      const m = INTENTION.exec(text);
      if (!m || !m[1]) {
        problems.push({ code: "unclassified-criterion", ref: `${source.requestId}#${index + 1}`, message: `Flow criterion ${index + 1} is neither framing nor a milestone intention; it is kept unclassified, not guessed.` });
        return;
      }
      const id = m[3];
      if (intentions.some((it) => it.id === id)) {
        problems.push({ code: "duplicate-intention", ref: id, message: `${id} appears more than once (criterion ${index + 1}); only its first occurrence is the primary intention.` });
        return;
      }
      const recommendation = m[4].trim();
      intentions.push({
        id, name: firstSentence(recommendation), milestone: m[1], motivation: promises.get(m[1]) ?? null,
        recommendation, test: null, original: text, criterionIndex: index, source, boardLandmark: null
      });
    });
    for (const id of INTENTION_IDS) {
      if (!intentions.some((it) => it.id === id)) problems.push({ code: "missing-intention", ref: id, message: `${id} is not among the flow Ask's criteria.` });
    }
    for (const it of intentions) {
      if (!INTENTION_IDS.includes(it.id)) problems.push({ code: "unclassified-criterion", ref: it.id, message: `${it.id} is outside F01–F14.` });
    }
    intentions.sort((a, b) => a.id.localeCompare(b.id));
  }

  let landmarks: RecoveredLandmark[] = [];
  let boardGuidance: VisionRecovery["boardGuidance"] = [];
  if (board.proposal) {
    if (board.proposal.normalized.acceptance.length !== EXPECTED_CRITERIA.board) {
      problems.push({ code: "criteria-count", ref: input.board.requestId, message: `The board Ask has ${board.proposal.normalized.acceptance.length} criteria; ${EXPECTED_CRITERIA.board} are expected.` });
    }
    ({ landmarks, guidance: boardGuidance } = parseLandmarks(board.proposal, problems));
    for (const landmark of landmarks) landmark.flowPromise = promises.get(landmark.id) ?? null;
  }

  // Trace both ways: each intention to its landmark, each landmark's IDs back to an intention of the same milestone.
  if (flow.proposal && board.proposal) {
    for (const it of intentions) {
      const holders = landmarks.filter((l) => l.intentionIds.includes(it.id));
      if (holders.length === 1 && holders[0].id === it.milestone) {
        it.boardLandmark = holders[0].id;
        it.test = holders[0].demonstration;
      } else {
        problems.push({ code: "landmark-mismatch", ref: it.id, message: holders.length === 0 ? `${it.id} (${it.milestone}) is on no board landmark.` : `${it.id} is ${it.milestone} in the flow Ask but on ${holders.map((l) => l.id).join(", ")} in the board.` });
      }
    }
    for (const landmark of landmarks) {
      for (const id of landmark.intentionIds) {
        if (!intentions.some((it) => it.id === id)) problems.push({ code: "landmark-mismatch", ref: id, message: `Board landmark ${landmark.id} lists ${id}, which the flow Ask doesn't define.` });
      }
    }
  }

  if (vision && flow.proposal && vision.versions.length > 0) {
    const original = vision.versions[0].text;
    if (!flow.proposal.normalized.desiredResult.includes(original)) {
      problems.push({ code: "vision-quote-mismatch", ref: input.lessonId, message: `The flow Ask does not quote version 1 of ${input.lessonId} verbatim.` });
    }
  }

  return {
    kind: "vision-recovery",
    project: input.project,
    status: problems.length === 0 ? "complete" : "incomplete",
    vision,
    sources: { flow: flow.record, board: board.record },
    framing,
    intentions,
    landmarks,
    boardGuidance,
    problems,
    readOnly: true
  };
}
