/**
 * The operator's own instructions, as one checked shape for both the Focus
 * Board's "you" steps and a plan's operator steps: each line says what to do,
 * and may carry a command or link, rough minutes, how to tell it worked and
 * how to undo it.
 */
import type { StepInstruction, StepMessage } from "./types.js";

/** The most instructions one step may have (the HTTP tick verb accepts indexes below this). */
export const MAX_INSTRUCTIONS = 100;
/** The most minutes one instruction may claim: a working day. */
const MAX_MINUTES = 480;

/** A blank opening can still carry a recorded destination or estimate. */
export function missingAction(line: unknown): boolean {
  const action = typeof line === "object" && line !== null ? (line as { text?: unknown }).text : line;
  return action == null || (typeof action === "string" && !action.trim());
}

/** Read the same labelled details from chat and older instructions. Never
 * infer a choice from its position or an estimate from the size of a task.
 * Unrecognised words stay in the instruction. Structured fields win. */
export function prepareInstruction(line: StepInstruction): StepInstruction {
  if (!line.text.includes("|") && !/^Open /i.test(line.text)) return line;
  const [action, ...fields] = line.text.split(/\s+\|\s+(?=(?:recommend|recommendation|why|reason|minutes|link):)/i);
  const out = { ...line, text: action };
  for (const field of fields) {
    const match = /^(recommend|recommendation|why|reason|minutes|link):\s*(.+)$/i.exec(field);
    const key = match?.[1].toLowerCase();
    const value = match?.[2].trim();
    if (value && (key === "recommend" || key === "recommendation") && !out.recommendation) out.recommendation = value;
    else if (value && (key === "why" || key === "reason") && !out.reason) out.reason = value;
    else if (value && key === "minutes" && !out.minutes && /^\d+$/.test(value) && +value > 0 && +value <= MAX_MINUTES) out.minutes = +value;
    else if (value && key === "link" && !out.link && exactLink(value)) out.link = value;
    else out.text += ` | ${field}`;
  }
  // A single destination given explicitly as "Open https://…" is already on record.
  const url = /^Open (https:\/\/\S+)$/i.exec(out.text)?.[1];
  if (!out.link && url && !/[.,;!?)]$/.test(url) && exactLink(url)) out.link = url;
  return out;
}

export function exactLink(value: string): URL | null {
  if (value.length > 500 || !/^https:\/\/[^\s]+$/.test(value)) return null;
  try {
    const url = new URL(value);
    return url.username || url.password ? null : url;
  } catch {
    return null;
  }
}

/** Gaps in the opening part and whole-step estimate, for the save receipt. */
export function missingDetails(lines: readonly StepInstruction[], later: boolean, supplied: boolean): string[] {
  const missing: string[] = [];
  if (!supplied) missing.push("what to do or decide");
  if (!lines[0]?.recommendation) missing.push("recommendation");
  if (!lines[0]?.reason) missing.push("reason");
  if (!totalInstructionMinutes(lines)) missing.push("minutes");
  if (!later) missing.push("what it frees");
  if (!lines[0]?.link || !exactLink(lines[0].link)) missing.push("exact link");
  return missing;
}

/** Checks instructions someone wrote: each a string, or { text, command?, link?, minutes?, check?, undo?, materials? } with an https link. */
export function parseStepInstructions(value: unknown, what: string): StepInstruction[] {
  if (value !== undefined && value !== null && !Array.isArray(value)) throw new Error(`${what} instructions must be a list.`);
  const list = Array.isArray(value) ? value : [];
  if (list.length > MAX_INSTRUCTIONS) throw new Error(`${what} has more than ${MAX_INSTRUCTIONS} instructions.`);
  return list.map((line, n): StepInstruction => {
    const label = `${what} instruction ${n + 1}`;
    if (typeof line === "string") return { text: text(line, label) };
    const entry = (line ?? {}) as Record<string, unknown>;
    const out: StepInstruction = { text: text(entry.text, label) };
    for (const key of ["recommendation", "reason"] as const) {
      if (typeof entry[key] === "string" && entry[key].trim()) out[key] = text(entry[key], `${label} ${key}`);
    }
    const command = optText(entry.command, `${label} command`, 1000);
    const link = optText(entry.link, `${label} link`, 500);
    if (command) out.command = command;
    if (link) {
      if (!/^https:\/\//.test(link)) throw new Error(`${what} links must be https URLs.`);
      out.link = link;
    }
    if (entry.minutes !== undefined && entry.minutes !== null && entry.minutes !== "") {
      const minutes = Number(entry.minutes);
      if (!Number.isFinite(minutes) || minutes <= 0 || minutes > MAX_MINUTES) throw new Error(`${label} minutes must be a number from 1 to ${MAX_MINUTES}.`);
      out.minutes = Math.max(1, Math.round(minutes));
    }
    const check = optText(entry.check, `${label} check`, 500);
    const undo = optText(entry.undo, `${label} undo`, 500);
    if (check) out.check = check;
    if (undo) out.undo = undo;
    const materials = materialList(entry.materials, `${label} materials`);
    if (materials.length > 0) out.materials = materials;
    if (entry.message !== undefined && entry.message !== null) out.message = parseStepMessage(entry.message, `${label} message`);
    // null takes a message away, and stays said until keepMessages has read it.
    else if (entry.message === null) out.message = undefined;
    return out;
  });
}

/** The longest a prepared message may be. */
export const MAX_MESSAGE = 4000;
/** The longest a prepared message's recipient may be. */
export const MAX_MESSAGE_TO = 120;

/** Checks a prepared message: who it is for, on one line, and its words. */
export function parseStepMessage(value: unknown, what: string): StepMessage {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${what} must be { to, body }.`);
  const { to, body } = value as Record<string, unknown>;
  return { to: text(to, `${what} recipient`, MAX_MESSAGE_TO).replace(/\s+/g, " "), body: text(body, `${what} text`, MAX_MESSAGE) };
}

/**
 * Prepared messages carried onto rewritten instructions: a line whose words
 * stayed keeps its message unless the rewrite brings its own, or takes it away
 * (`message` given with nothing in it). Lines that read the same are matched
 * in order, so one person's message never lands on another's line.
 */
export function keepMessages(before: readonly StepInstruction[], after: readonly StepInstruction[]): StepInstruction[] {
  const left = [...before];
  return after.map((line) => {
    const at = left.findIndex((old) => old.text === line.text);
    const old = at === -1 ? undefined : left.splice(at, 1)[0];
    const { message: own, ...rest } = line;
    const message = own ?? ("message" in line ? undefined : old?.message);
    return message ? { ...rest, message } : rest;
  });
}

/** Whether two prepared messages say the same thing to the same person. */
export function sameMessage(a: StepMessage | undefined, b: StepMessage | undefined): boolean {
  return a?.to === b?.to && a?.body === b?.body;
}

/** The stamp for a change to a step's ticks: now, or just after the last stamp when the clock hasn't moved past it. */
export function nextCheckedAt(step: { checkedAt?: string }, now: Date): string {
  const last = step.checkedAt ? Date.parse(step.checkedAt) : Number.NaN;
  const at = Number.isNaN(last) || now.getTime() > last ? now.getTime() : last + 1;
  return new Date(at).toISOString();
}

/** The most materials one instruction may list. */
const MAX_MATERIALS = 12;

function materialList(value: unknown, what: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`${what} must be a list.`);
  if (value.length > MAX_MATERIALS) throw new Error(`${what} has more than ${MAX_MATERIALS} items.`);
  return value.map((item, n) => text(item, `${what} ${n + 1}`, 200));
}

/**
 * The ticks that still stand after a step's instructions are rewritten. A tick
 * answered "this line is done" for the words it saw, and later lines build on
 * earlier ones, so every tick from the first changed line on must be checked
 * again. Ticks on the unchanged lines before it are kept. A prepared message
 * changes how a line is done, not what it asks, so it clears no other line. A
 * new or different message does open its own line again: nobody has sent it.
 */
export function ticksAfterRewrite(before: readonly StepInstruction[], after: readonly StepInstruction[], checked: readonly number[]): number[] {
  let same = 0;
  while (same < before.length && same < after.length && sameInstruction(before[same], after[same])) same++;
  return [...new Set(checked)].filter((index) => Number.isInteger(index) && index >= 0 && index < same && (!after[index].message || sameMessage(before[index].message, after[index].message))).sort((a, b) => a - b);
}

function sameInstruction(a: StepInstruction, b: StepInstruction): boolean {
  const norm = (line: StepInstruction) =>
    JSON.stringify([line.text, line.command ?? null, line.link ?? null, line.minutes ?? null, line.check ?? null, line.undo ?? null, line.materials ?? []]);
  return norm(a) === norm(b);
}

/** The subtotal of the parts with recorded estimates. */
export function instructionMinutes(instructions: readonly StepInstruction[]): number | undefined {
  return instructions.reduce((sum, line) => sum + (line.minutes ?? 0), 0) || undefined;
}

/** Only a complete set of estimates says how long the whole step takes. */
export function totalInstructionMinutes(instructions: readonly StepInstruction[]): number | undefined {
  return instructions.every((line) => line.minutes && line.minutes > 0) ? instructionMinutes(instructions) : undefined;
}

function text(value: unknown, what: string, max = 2000): string {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${what} is required.`);
  if (value.length > max) throw new Error(`${what} is too long.`);
  return value.trim();
}

function optText(value: unknown, what: string, max = 2000): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return text(value, what, max);
}
