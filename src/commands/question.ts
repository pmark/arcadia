import { readFileSync } from "node:fs";
import type { CommandSuccess } from "../cli/response.js";
import { createSuccess } from "../cli/response.js";
import { validationError } from "../cli/errors.js";
import { resolveReadyWorkspace } from "../cli/workspace.js";
import { openDatabase } from "../db/connection.js";
import {
  acknowledgeOperatorQuestion,
  answerOperatorQuestion,
  askOperatorQuestion,
  getOperatorQuestion,
  listOpenOperatorQuestions,
  withdrawOperatorQuestion,
  type OperatorQuestionRecord
} from "../operatorQuestions/store.js";

/** The `arcadia question` commands: a record of what an agent asked the operator and what he selected. Authorize nothing. */

/** Channels a terminal may claim. `desk` and `desk-press` belong to the Desk's own press route, never the CLI. */
const CLI_ANSWER_CHANNELS = ["cli", "chat", "discord"];

type Workspace = { workspace: string; now?: Date };

function withQuestionDatabase<T>(workspace: string, command: string, run: (db: ReturnType<typeof openDatabase>) => T): CommandSuccess<T> {
  const { workspacePath } = resolveReadyWorkspace(workspace);
  const db = openDatabase(workspacePath);
  try {
    return createSuccess({ command, workspace: workspacePath, data: run(db) });
  } finally {
    db.close();
  }
}

export interface QuestionAskOptions extends Workspace {
  file: string;
  asker?: string;
}

/** File one question from a JSON file (`-` reads standard input). Refuses, naming the reason, and writes nothing on any violation. */
export function runQuestionAskCommand(options: QuestionAskOptions): CommandSuccess<{ question: OperatorQuestionRecord }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(options.file === "-" ? 0 : options.file, "utf8"));
  } catch (error) {
    throw validationError(`Could not read the question JSON from ${options.file}: ${error instanceof Error ? error.message : String(error)}`, { file: options.file });
  }
  if (options.asker && parsed && typeof parsed === "object" && !Array.isArray(parsed) && !("asker" in parsed)) {
    parsed = { ...parsed, asker: options.asker };
  }
  return withQuestionDatabase(options.workspace, "question.ask", (db) => ({ question: askOperatorQuestion(db, parsed, options.now) }));
}

export interface QuestionShowOptions extends Workspace {
  id?: string;
}

/** One question by id, or every open question when no id is given. Reads only. */
export function runQuestionShowCommand(options: QuestionShowOptions): CommandSuccess<{ questions: OperatorQuestionRecord[] }> {
  return withQuestionDatabase(options.workspace, "question.show", (db) => {
    if (!options.id) return { questions: listOpenOperatorQuestions(db) };
    const question = getOperatorQuestion(db, options.id);
    if (!question) throw validationError(`Question ${options.id} does not exist.`, { id: options.id });
    return { questions: [question] };
  });
}

export interface QuestionAnswerOptions extends Workspace {
  id: string;
  letter: string;
  expectRevision: string;
  channel?: string;
}

/** Record his selection if the revision still matches. Records which option, never his words. */
export function runQuestionAnswerCommand(options: QuestionAnswerOptions): CommandSuccess<{ question: OperatorQuestionRecord }> {
  if (!/^\d+$/.test(options.expectRevision)) {
    throw validationError("--expect-revision must be the question's current revision, a whole number.", { expectRevision: options.expectRevision });
  }
  const channel = (options.channel ?? "cli").trim().toLowerCase();
  if (!CLI_ANSWER_CHANNELS.includes(channel)) {
    throw validationError(`--channel must be one of ${CLI_ANSWER_CHANNELS.join(", ")}; "${channel}" is refused because a Desk press cannot be recorded from the CLI.`, { channel });
  }
  return withQuestionDatabase(options.workspace, "question.answer", (db) => ({
    question: answerOperatorQuestion(db, {
      id: options.id,
      letter: options.letter,
      expectRevision: Number(options.expectRevision),
      channel,
      now: options.now
    })
  }));
}

export interface QuestionWithdrawOptions extends Workspace {
  id: string;
}

export function runQuestionWithdrawCommand(options: QuestionWithdrawOptions): CommandSuccess<{ question: OperatorQuestionRecord }> {
  return withQuestionDatabase(options.workspace, "question.withdraw", (db) => ({ question: withdrawOperatorQuestion(db, options.id, options.now) }));
}

export interface QuestionAckOptions extends Workspace {
  id: string;
  session: string;
}

/** The asking session records that it saw the answer. Writes only the ack. */
export function runQuestionAckCommand(options: QuestionAckOptions): CommandSuccess<{ question: OperatorQuestionRecord; created: boolean }> {
  return withQuestionDatabase(options.workspace, "question.ack", (db) =>
    acknowledgeOperatorQuestion(db, { id: options.id, session: options.session, now: options.now }));
}

export function renderQuestionSuccess(response: CommandSuccess<{ question: OperatorQuestionRecord; created?: boolean }>): string[] {
  const { question, created } = response.data;
  const lines = renderQuestion(question);
  if (created === false) lines.push("Already acknowledged; nothing was changed.");
  return lines;
}

export function renderQuestionShowSuccess(response: CommandSuccess<{ questions: OperatorQuestionRecord[] }>): string[] {
  const { questions } = response.data;
  if (questions.length === 0) return ["No open operator questions."];
  return questions.flatMap((question, index) => (index === 0 ? renderQuestion(question) : ["", ...renderQuestion(question)]));
}

function renderQuestion(question: OperatorQuestionRecord): string[] {
  const lines = [
    `${question.id} · revision ${question.revision} · ${question.status} · ${question.kind} · asked by ${question.asker}`,
    question.question,
    ...question.options.map((option) => {
      const recommended = question.recommendation.letter === option.letter ? " (recommended)" : "";
      const extra = [option.cost ? `cost: ${option.cost}` : null, option.forecloses ? `forecloses: ${option.forecloses}` : null].filter(Boolean).join("; ");
      return `  ${option.letter}. ${option.label}${recommended}: ${option.consequence}${extra ? ` [${extra}]` : ""}`;
    }),
    `Recommendation: ${question.recommendation.letter} (${question.recommendation.confidence} confidence)${question.recommendation.rationale ? `, ${question.recommendation.rationale}` : ""}`
  ];
  if (question.blocks) lines.push(`Blocks: ${question.blocks}`);
  if (question.deadline) lines.push(`Deadline (informational; silence never answers): ${question.deadline}`);
  if (question.supersedes) lines.push(`Replaces: ${question.supersedes}`);
  if (question.supersededBy.length > 0) lines.push(`Replaced by: ${question.supersededBy.join(", ")}`);
  if (question.answer) lines.push(`Answered: ${question.answer.letter} via ${question.answer.channel} at ${question.answer.at}`);
  if (question.ack) lines.push(`Seen by ${question.ack.session} at ${question.ack.at}`);
  return lines;
}
