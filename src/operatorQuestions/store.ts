import { randomBytes } from "node:crypto";
import type Database from "better-sqlite3";
import { validationError } from "../cli/errors.js";
import { writeTransaction } from "../db/connection.js";
import { DECISION_CARD_EXCLUDED_KINDS } from "../decisions/card.js";

/**
 * The operator question record: one place an agent files a question for the
 * operator, one place his selection is recorded, and one place the asking
 * session acknowledges it saw the answer.
 *
 * Record only. A question is never an Action, Agent Ask, Run, review item or
 * operator interaction, and no review, approve or dispatch path reads this
 * table. An answer records which option he selected and nothing he said (the
 * operator_interactions table is his exact words). Open questions are never
 * closed by silence: there is no default, auto-decide or settle-default field,
 * and `ask` refuses one by name. Once answered, the answer fields are never
 * edited; a new question with a `supersedes` link replaces an answered one.
 */

export const OPERATOR_QUESTION_MAX_OPTIONS = 4;
export const OPERATOR_QUESTION_MIN_OPTIONS = 2;
export const OPERATOR_QUESTION_STATUSES = ["open", "answered", "withdrawn"] as const;
export type OperatorQuestionStatus = (typeof OPERATOR_QUESTION_STATUSES)[number];
/** Where a selection was made. `desk` is the Desk press; the CLI refuses it (see commands/question.ts), so a press cannot be forged from a terminal. */
export const OPERATOR_QUESTION_CHANNELS = ["cli", "chat", "discord", "desk"] as const;
export const OPERATOR_QUESTION_CONFIDENCE = ["low", "medium", "high"] as const;
export type OperatorQuestionConfidence = (typeof OPERATOR_QUESTION_CONFIDENCE)[number];

const LETTERS = ["A", "B", "C", "D"] as const;
const LIMITS = { asker: 200, kind: 64, question: 1000, label: 200, consequence: 1000, cost: 200, forecloses: 500, blocks: 500, rationale: 1000 };

export interface OperatorQuestionOption {
  letter: string;
  label: string;
  consequence: string;
  cost: string | null;
  forecloses: string | null;
}

export interface OperatorQuestionRecommendation {
  letter: string;
  confidence: OperatorQuestionConfidence;
  rationale: string | null;
}

export interface OperatorQuestionAnswer {
  letter: string;
  channel: string;
  at: string;
}

export interface OperatorQuestionAck {
  session: string;
  at: string;
}

export interface OperatorQuestionRecord {
  id: string;
  revision: number;
  status: OperatorQuestionStatus;
  asker: string;
  kind: string;
  question: string;
  options: OperatorQuestionOption[];
  recommendation: OperatorQuestionRecommendation;
  deadline: string | null;
  blocks: string | null;
  supersedes: string | null;
  /** Ids of later questions that replace this one; derived, never stored on this row. */
  supersededBy: string[];
  answer: OperatorQuestionAnswer | null;
  ack: OperatorQuestionAck | null;
  createdAt: string;
  updatedAt: string;
}

interface Row {
  id: string; revision: number; status: OperatorQuestionStatus; asker: string; kind: string; question: string;
  options: string; recommendation: string; deadline: string | null; blocks: string | null; supersedes: string | null;
  answer: string | null; ack: string | null; created_at: string; updated_at: string;
}

export function ensureOperatorQuestionTable(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS operator_questions (
    id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL CHECK (status IN ('open', 'answered', 'withdrawn')),
    asker TEXT NOT NULL,
    kind TEXT NOT NULL,
    question TEXT NOT NULL,
    options TEXT NOT NULL,
    recommendation TEXT NOT NULL,
    deadline TEXT,
    blocks TEXT,
    supersedes TEXT,
    answer TEXT,
    ack TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_operator_questions_status ON operator_questions(status);
  CREATE INDEX IF NOT EXISTS idx_operator_questions_supersedes ON operator_questions(supersedes);`);
}

const FORBIDDEN_FIELD = /^(default|autodecide|settledefault)/;
const OPTION_FIELDS = new Set(["letter", "label", "consequence", "cost", "forecloses"]);
const QUESTION_FIELDS = new Set(["asker", "kind", "question", "options", "recommendation", "deadline", "blocks", "supersedes"]);
const RECOMMENDATION_FIELDS = new Set(["letter", "confidence", "rationale"]);

/**
 * Validate one question and file it, or refuse naming the reason and write nothing.
 * `input` is untrusted parsed JSON.
 */
export function askOperatorQuestion(db: Database.Database, input: unknown, now: Date = new Date()): OperatorQuestionRecord {
  const body = record(input, "The question");
  refuseTimedDefaults(body);
  refuseUnknown(body, QUESTION_FIELDS, "question");

  const asker = text(body.asker, "asker", LIMITS.asker);
  const kind = text(body.kind, "kind", LIMITS.kind).toLowerCase().replace(/[_\s]+/g, "-");
  if (DECISION_CARD_EXCLUDED_KINDS.has(kind)) {
    throw validationError(`A question of kind "${kind}" is refused: that kind never goes through the question record, because it carries its own authority gate.`, { kind });
  }
  const question = text(body.question, "question", LIMITS.question);
  const options = parseOptions(body.options);
  const recommendation = parseRecommendation(body.recommendation, options);
  const deadline = optionalInstant(body.deadline, "deadline");
  const blocks = optionalText(body.blocks, "blocks", LIMITS.blocks);
  const supersedes = optionalText(body.supersedes, "supersedes", 64);

  const timestamp = now.toISOString();
  return writeTransaction(db, () => {
    if (supersedes) {
      const target = db.prepare("SELECT status FROM operator_questions WHERE id = ?").get(supersedes) as { status: string } | undefined;
      if (!target) throw validationError(`Question ${supersedes} does not exist, so it cannot be superseded.`, { supersedes });
      if (target.status !== "answered") {
        throw validationError(`Question ${supersedes} is ${target.status}; only an answered question is replaced by a new one (withdraw an open one instead).`, { supersedes, status: target.status });
      }
    }
    const id = newId(db);
    db.prepare(
      `INSERT INTO operator_questions
        (id, revision, status, asker, kind, question, options, recommendation, deadline, blocks, supersedes, answer, ack, created_at, updated_at)
       VALUES (?, 1, 'open', ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`
    ).run(id, asker, kind, question, JSON.stringify(options), JSON.stringify(recommendation), deadline, blocks, supersedes, timestamp, timestamp);
    return mustGet(db, id);
  });
}

export function getOperatorQuestion(db: Database.Database, id: string): OperatorQuestionRecord | null {
  const row = db.prepare("SELECT * FROM operator_questions WHERE id = ?").get(id) as Row | undefined;
  return row ? toRecord(db, row) : null;
}

export function listOpenOperatorQuestions(db: Database.Database): OperatorQuestionRecord[] {
  return (db.prepare("SELECT * FROM operator_questions WHERE status = 'open' ORDER BY created_at, id").all() as Row[]).map((row) => toRecord(db, row));
}

/**
 * Record his selection. One conditional UPDATE compares the revision and the open
 * status, so a stale revision writes nothing and of two racing answers exactly one wins.
 */
export function answerOperatorQuestion(
  db: Database.Database,
  input: { id: string; letter: string; expectRevision: number; channel?: string; now?: Date }
): OperatorQuestionRecord {
  if (!Number.isInteger(input.expectRevision) || input.expectRevision < 1) {
    throw validationError("--expect-revision must be the question's current revision, a whole number of 1 or more.", { expectRevision: input.expectRevision });
  }
  const letter = input.letter.trim().toUpperCase();
  const channel = (input.channel ?? "cli").trim().toLowerCase();
  if (!(OPERATOR_QUESTION_CHANNELS as readonly string[]).includes(channel)) {
    throw validationError(`channel must be one of ${OPERATOR_QUESTION_CHANNELS.join(", ")}.`, { channel });
  }
  const timestamp = (input.now ?? new Date()).toISOString();
  const existing = getOperatorQuestion(db, input.id);
  if (!existing) throw validationError(`Question ${input.id} does not exist.`, { id: input.id });
  if (!existing.options.some((option) => option.letter === letter)) {
    throw validationError(`Question ${input.id} has no option ${letter}; choose one of ${existing.options.map((option) => option.letter).join(", ")}.`, { id: input.id, letter });
  }
  const answer: OperatorQuestionAnswer = { letter, channel, at: timestamp };
  const result = db.prepare(
    `UPDATE operator_questions
     SET status = 'answered', revision = revision + 1, answer = ?, updated_at = ?
     WHERE id = ? AND revision = ? AND status = 'open'`
  ).run(JSON.stringify(answer), timestamp, input.id, input.expectRevision);
  if (result.changes !== 1) throw refusal(db, input.id, "answered", input.expectRevision);
  return mustGet(db, input.id);
}

/** Withdraw an open question. Refused once it is answered or already withdrawn. */
export function withdrawOperatorQuestion(db: Database.Database, id: string, now: Date = new Date()): OperatorQuestionRecord {
  if (!getOperatorQuestion(db, id)) throw validationError(`Question ${id} does not exist.`, { id });
  const result = db.prepare(
    `UPDATE operator_questions SET status = 'withdrawn', revision = revision + 1, updated_at = ? WHERE id = ? AND status = 'open'`
  ).run(now.toISOString(), id);
  if (result.changes !== 1) throw refusal(db, id, "withdrawn", null);
  return mustGet(db, id);
}

/**
 * The asking session (and only it) records that it saw the answer. Writes only the ack column
 * (and the row's updated_at); an already acknowledged answer is returned as it is.
 */
export function acknowledgeOperatorQuestion(
  db: Database.Database,
  input: { id: string; session: string; now?: Date }
): { question: OperatorQuestionRecord; created: boolean } {
  const session = text(input.session, "session", LIMITS.asker);
  const timestamp = (input.now ?? new Date()).toISOString();
  const existing = getOperatorQuestion(db, input.id);
  if (!existing) throw validationError(`Question ${input.id} does not exist.`, { id: input.id });
  if (existing.status !== "answered") {
    throw validationError(`Question ${input.id} is ${existing.status}; only an answered question is acknowledged.`, { id: input.id, status: existing.status });
  }
  if (session !== existing.asker) {
    throw validationError(`Question ${input.id} was asked by ${existing.asker}; only that session acknowledges its answer. Nothing was written.`, { id: input.id, asker: existing.asker, session });
  }
  const ack: OperatorQuestionAck = { session, at: timestamp };
  const result = db.prepare(
    `UPDATE operator_questions SET ack = ?, updated_at = ? WHERE id = ? AND status = 'answered' AND ack IS NULL`
  ).run(JSON.stringify(ack), timestamp, input.id);
  return { question: mustGet(db, input.id), created: result.changes === 1 };
}

/** Why a conditional write changed nothing, read after the fact; nothing was written. */
function refusal(db: Database.Database, id: string, wanted: "answered" | "withdrawn", expectRevision: number | null): Error {
  const current = getOperatorQuestion(db, id);
  if (!current) return validationError(`Question ${id} does not exist.`, { id });
  if (current.status !== "open") {
    return validationError(`Question ${id} is already ${current.status} at revision ${current.revision}; nothing was written.`, { id, reason: `already_${current.status}`, revision: current.revision });
  }
  return validationError(
    `Question ${id} is at revision ${current.revision}, not ${expectRevision}; nothing was written. Show it again before ${wanted === "answered" ? "answering" : "withdrawing"}.`,
    { id, reason: "stale_revision", expectedRevision: expectRevision, revision: current.revision }
  );
}

function refuseTimedDefaults(value: unknown, trail = ""): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => refuseTimedDefaults(item, `${trail}[${index}]`));
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_FIELD.test(key.toLowerCase().replace(/[^a-z]/g, ""))) {
      throw validationError(
        `The field "${trail}${key}" is refused: open questions are never closed by silence, so a question carries no default, auto_decide or settle_default.`,
        { field: `${trail}${key}` }
      );
    }
    refuseTimedDefaults(child, `${trail}${key}.`);
  }
}

function refuseUnknown(value: Record<string, unknown>, allowed: Set<string>, where: string): void {
  const unknown = Object.keys(value).filter((key) => !allowed.has(key));
  if (unknown.length > 0) throw validationError(`Unknown ${where} field${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}.`, { fields: unknown });
}

function parseOptions(value: unknown): OperatorQuestionOption[] {
  if (!Array.isArray(value)) throw validationError("options must be a list of 2 to 4 options.", {});
  if (value.length > OPERATOR_QUESTION_MAX_OPTIONS) {
    throw validationError(`A question has at most ${OPERATOR_QUESTION_MAX_OPTIONS} options; this one has ${value.length}.`, { options: value.length });
  }
  if (value.length < OPERATOR_QUESTION_MIN_OPTIONS) {
    throw validationError(`A question needs at least ${OPERATOR_QUESTION_MIN_OPTIONS} options to be a choice.`, { options: value.length });
  }
  const seen = new Set<string>();
  return value.map((raw, index) => {
    const option = record(raw, `Option ${index + 1}`);
    refuseUnknown(option, OPTION_FIELDS, `option ${index + 1}`);
    const letter = option.letter === undefined ? LETTERS[index] : String(option.letter).trim().toUpperCase();
    if (!(LETTERS as readonly string[]).includes(letter) || seen.has(letter)) {
      throw validationError(`Option ${index + 1} needs a distinct letter from A to D.`, { letter });
    }
    seen.add(letter);
    return {
      letter,
      label: text(option.label, `option ${letter} label`, LIMITS.label),
      consequence: text(option.consequence, `option ${letter} consequence`, LIMITS.consequence),
      cost: optionalText(option.cost, `option ${letter} cost`, LIMITS.cost),
      forecloses: optionalText(option.forecloses, `option ${letter} forecloses`, LIMITS.forecloses)
    };
  });
}

function parseRecommendation(value: unknown, options: OperatorQuestionOption[]): OperatorQuestionRecommendation {
  const raw = record(value, "recommendation");
  refuseUnknown(raw, RECOMMENDATION_FIELDS, "recommendation");
  const letter = text(raw.letter, "recommendation letter", 1).toUpperCase();
  if (!options.some((option) => option.letter === letter)) {
    throw validationError(`The recommendation names option ${letter}, which this question does not have.`, { letter });
  }
  const confidence = text(raw.confidence, "recommendation confidence", 16).toLowerCase();
  if (!(OPERATOR_QUESTION_CONFIDENCE as readonly string[]).includes(confidence)) {
    throw validationError(`recommendation confidence must be one of ${OPERATOR_QUESTION_CONFIDENCE.join(", ")}.`, { confidence });
  }
  return { letter, confidence: confidence as OperatorQuestionConfidence, rationale: optionalText(raw.rationale, "recommendation rationale", LIMITS.rationale) };
}

function record(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw validationError(`${what} must be a JSON object.`, {});
  return value as Record<string, unknown>;
}

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== "string" || !value.trim()) throw validationError(`${field} is required and must be text.`, { field });
  const trimmed = value.trim();
  if (trimmed.length > max) throw validationError(`${field} is longer than ${max} characters.`, { field });
  return trimmed;
}

function optionalText(value: unknown, field: string, max: number): string | null {
  return value === undefined || value === null ? null : text(value, field, max);
}

function optionalInstant(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  const parsed = new Date(text(value, field, 64));
  if (!Number.isFinite(parsed.getTime())) throw validationError(`${field} must be a valid ISO-8601 instant.`, { field });
  return parsed.toISOString();
}

function newId(db: Database.Database): string {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = `oq-${randomBytes(4).toString("hex")}`;
    if (!db.prepare("SELECT 1 FROM operator_questions WHERE id = ?").get(id)) return id;
  }
  throw validationError("Could not allocate a question id; try again.", {});
}

function mustGet(db: Database.Database, id: string): OperatorQuestionRecord {
  const found = getOperatorQuestion(db, id);
  if (!found) throw validationError(`Question ${id} does not exist.`, { id });
  return found;
}

function toRecord(db: Database.Database, row: Row): OperatorQuestionRecord {
  const supersededBy = (db.prepare("SELECT id FROM operator_questions WHERE supersedes = ? ORDER BY created_at, id").all(row.id) as Array<{ id: string }>).map((r) => r.id);
  return {
    id: row.id,
    revision: row.revision,
    status: row.status,
    asker: row.asker,
    kind: row.kind,
    question: row.question,
    options: JSON.parse(row.options) as OperatorQuestionOption[],
    recommendation: JSON.parse(row.recommendation) as OperatorQuestionRecommendation,
    deadline: row.deadline,
    blocks: row.blocks,
    supersedes: row.supersedes,
    supersededBy,
    answer: row.answer ? (JSON.parse(row.answer) as OperatorQuestionAnswer) : null,
    ack: row.ack ? (JSON.parse(row.ack) as OperatorQuestionAck) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
