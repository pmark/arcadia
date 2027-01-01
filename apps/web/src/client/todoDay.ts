/**
 * What the operator kept for today on their to-do list (views/Todo.tsx). On
 * this device only, and only until the day ends: keeping a step changes
 * nothing about it, and tomorrow's list is sorted afresh.
 */
import { useRef, useState } from "react";

const KEY = "arcadia.todo.kept";
const NONE: string[] = [];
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
  const [, draw] = useState(0);
  const saved = useRef<{ day: string; ids: string[] } | null>(null);
  saved.current ??= { day: dayOf(new Date()), ids: keptToday() };
  /** A screen left open overnight starts the new day with nothing kept. */
  const ids = () => saved.current!.day === dayOf(new Date()) ? saved.current!.ids : NONE;
  return [ids(), (change) => {
    saved.current = { day: dayOf(new Date()), ids: change(ids()) };
    try {
      localStorage.setItem(KEY, JSON.stringify(saved.current));
    } catch {
      // It still lasts while the screen is open.
    }
    draw((was) => was + 1);
  }];
}
