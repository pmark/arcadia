/** The to-do list's words and its two halves (views/Todo.tsx). Pure: no reads, no clock. */
import type { ComesBack, NextStep, NextSteps } from "../../../../src/loop/nextStep.ts";

/** One thing on the operator's list. */
export interface Todo {
  id: string;
  project: string;
  title: string;
  target: NextStep["target"];
  why: string;
  minutes: number | null;
  desk: boolean;
  revision?: string;
  /** Null when it can't be put off: a question waits for its answer, and an older host names no day. */
  back: ComesBack | null;
}

/** Everything that waits for the operator, best first, and what still has to be made ready for them last. */
export function todosOf({ order, prepare }: Pick<NextSteps, "order" | "prepare">): Todo[] {
  return [
    ...order.map(({ id, project, title, target, why, minutes, desk, revision, back }) => ({ id, project, title, target, why, minutes, desk, back: back ?? null, ...(revision ? { revision } : {}) })),
    ...prepare.map(({ code, project, title, revision, back }) => ({ id: `step:${project}:${code}`, project, title, target: { kind: "step" as const, id: code }, why: "Nobody has worked out how to do it yet.", minutes: null, desk: false, back: back ?? null, ...(revision ? { revision } : {}) }))
  ];
}

/** What is still to sort, and what stays for today. */
export function halves(todos: readonly Todo[], kept: readonly string[], gone: ReadonlySet<string>): { deck: Todo[]; today: Todo[] } {
  const here = todos.filter(({ id }) => !gone.has(id));
  const toSort = ({ id, back }: Todo) => back !== null && !kept.includes(id);
  return { deck: here.filter(toSort), today: here.filter((todo) => !toSort(todo)) };
}

/** The start of the day this many days from now, where the operator is. */
export function dayIn(days: number, now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
}

/** "tomorrow", "on Thursday" within the week, else "on January 15". */
export function dayWords(days: number, now: Date): string {
  if (days <= 1) return "tomorrow";
  return `on ${dayIn(days, now).toLocaleDateString("en-US", days < 7 ? { weekday: "long" } : { month: "long", day: "numeric" })}`;
}
