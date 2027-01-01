/**
 * What the operator kept for today on their to-do list (views/Todo.tsx). On
 * this device only, and only until the day ends: keeping a step changes
 * nothing about it, and tomorrow's list is sorted afresh.
 */
import { useState } from "react";

const KEY = "arcadia.todo.kept";
const dayOf = (now: Date) => `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;

export function keptToday(now = new Date()): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as { day?: unknown; ids?: unknown } | null;
    return saved?.day === dayOf(now) && Array.isArray(saved.ids) ? saved.ids.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function useKeptToday(): [string[], (change: (kept: string[]) => string[]) => void] {
  const [kept, setKept] = useState(() => keptToday());
  return [kept, (change) => setKept((was) => {
    const now = change(was);
    try {
      localStorage.setItem(KEY, JSON.stringify({ day: dayOf(new Date()), ids: now }));
    } catch {
      // It still lasts while the screen is open.
    }
    return now;
  })];
}
