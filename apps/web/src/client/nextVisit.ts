/**
 * Where the operator is on the next step screen: what they passed over, and
 * the time box they are in. Only for this tab: passing a step over changes
 * nothing about it, and a closed tab starts from the best step again.
 */
import { useState } from "react";
import type { NextStep } from "../../../../src/loop/nextStep.ts";

export interface Run { ids: string[]; minutes: number }
export interface Visit { skipped: string[]; run: Run | null }

/** Longer than any sitting: after this, what was passed over is offered again. */
const LASTS_MS = 4 * 3_600_000;

const KEY = "arcadia.next-step";
const NONE: Visit = { skipped: [], run: null };
const words = (value: unknown): value is string[] => Array.isArray(value) && value.every((entry) => typeof entry === "string");

export function savedVisit(): Visit {
  try {
    const value = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as (Partial<Visit> & { at?: number }) | null;
    if (!value || Date.now() - (value.at ?? 0) > LASTS_MS) return NONE;
    const run = value.run;
    return { skipped: words(value.skipped) ? value.skipped : [], run: run && words(run.ids) && typeof run.minutes === "number" ? { ids: run.ids, minutes: run.minutes } : null };
  } catch {
    return NONE;
  }
}

function store(visit: Visit): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...visit, at: Date.now() }));
  } catch {
    // It still lasts while the screen is open.
  }
}

/** The step to show now, and the steps it is one of: those of the sitting while any is left, else all of them. Zen's home names this same step. */
export function placeIn(order: readonly NextStep[], { skipped, run }: Visit): { going: NextStep[]; list: readonly NextStep[]; index: number } {
  const going = run ? run.ids.flatMap((id) => order.find((step) => step.id === id) ?? []) : [];
  const list = going.length ? going : order;
  return { going, list, index: Math.max(0, list.findIndex(({ id }) => !skipped.includes(id))) };
}

/** The sitting is over and has been said so: the next visit starts from the best step. */
export const endVisit = (): void => store(NONE);

export function useNextVisit(): [Visit, (change: Partial<Visit>) => void] {
  const [visit, setVisit] = useState(savedVisit);
  return [visit, (change) => {
    const next = { ...visit, ...change };
    setVisit(next);
    store(next);
  }];
}
