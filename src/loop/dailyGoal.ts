import { localDay } from "./rails.js";
import type { CardsFile, LoopStore } from "./store.js";

export type DailyGoal =
  | { day: string; state: "unset" | "skipped" }
  | { day: string; state: "set" | "met" | "continued"; title: string; stopTime: string | null };

export type DailyGoalChange =
  | { day: string; action: "set"; title: string; stopTime?: string }
  | { day: string; action: "skip" | "meet" | "continue" };

export function dailyGoal(file: CardsFile, now: Date): DailyGoal {
  const day = localDay(now, Intl.DateTimeFormat().resolvedOptions().timeZone);
  return file.dailyGoal?.day === day ? file.dailyGoal : { day, state: "unset" };
}

export function dailyGoalHolds(file: CardsFile, now: Date): boolean {
  return !!file.dailyGoal && dailyGoal(file, now).state === "met";
}

export function changeDailyGoal(store: LoopStore, change: DailyGoalChange, now: Date): DailyGoal {
  return store.updateCards((file) => {
    const current = dailyGoal(file, now);
    if (change.day !== current.day) throw new Error("The day changed. Refresh Focus to see today's goal.");
    const { day } = current;
    // Repeated presses are harmless, and a late press can't replace a choice made elsewhere.
    if (change.action === "set" && current.state === "unset") {
      const title = change.title.trim();
      if (!title || title.length > 500) throw new Error("Enter a goal of up to 500 characters.");
      const stopTime = change.stopTime ?? null;
      if (stopTime !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(stopTime)) throw new Error("Choose a stopping time.");
      file.dailyGoal = { day, state: "set", title, stopTime };
    } else if (change.action === "skip" && current.state === "unset") {
      file.dailyGoal = { day, state: "skipped" };
    } else if (change.action === "meet" && "title" in current && current.state === "set") {
      file.dailyGoal = { ...current, state: "met" };
    } else if (change.action === "continue" && "title" in current && current.state === "met") {
      file.dailyGoal = { ...current, state: "continued" };
    }
    return file.dailyGoal?.day === day ? file.dailyGoal : current;
  });
}
