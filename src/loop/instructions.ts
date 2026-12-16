/**
 * The operator's own instructions, as one checked shape for both the Focus
 * Board's "you" steps and a plan's operator steps: each line says what to do,
 * and may carry a command or link, rough minutes, how to tell it worked and
 * how to undo it.
 */
import type { StepInstruction } from "./types.js";

/** The most instructions one step may have (the HTTP tick verb accepts indexes below this). */
export const MAX_INSTRUCTIONS = 100;
/** The most minutes one instruction may claim: a working day. */
const MAX_MINUTES = 480;

/** Checks instructions someone wrote: each a string, or { text, command?, link?, minutes?, check?, undo? } with an https link. */
export function parseStepInstructions(value: unknown, what: string): StepInstruction[] {
  if (value !== undefined && value !== null && !Array.isArray(value)) throw new Error(`${what} instructions must be a list.`);
  const list = Array.isArray(value) ? value : [];
  if (list.length > MAX_INSTRUCTIONS) throw new Error(`${what} has more than ${MAX_INSTRUCTIONS} instructions.`);
  return list.map((line, n): StepInstruction => {
    const label = `${what} instruction ${n + 1}`;
    if (typeof line === "string") return { text: text(line, label) };
    const entry = (line ?? {}) as Record<string, unknown>;
    const out: StepInstruction = { text: text(entry.text, label) };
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
    return out;
  });
}

/** The rough minutes a set of instructions adds up to, or undefined when none says. */
export function instructionMinutes(instructions: readonly StepInstruction[]): number | undefined {
  const given = instructions.filter((line) => typeof line.minutes === "number");
  return given.length > 0 ? given.reduce((sum, line) => sum + (line.minutes ?? 0), 0) : undefined;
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
