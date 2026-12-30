import { localDay } from "./rails.js";

export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY = 86_400_000;
export const SCHEDULE_QUESTION = "When should it run? Give a weekday, a date, or a time with AM or PM. For repeating work, you can say daily or every Monday.";

export interface ScheduleTime {
  cadence: "once" | "daily" | "weekly";
  day: string;
  hour: number;
  minute: number;
  timeZone: string;
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Earliest occurrence in a fold. In a spring gap, move forward by the size of the gap. */
export function occurrence(day: string, time: ScheduleTime): Date {
  const midnight = Date.parse(day);
  const wall = midnight + (time.hour * 60 + time.minute) * 60_000;
  const format = new Intl.DateTimeFormat("en-CA", { timeZone: time.timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
  const wallOf = (ms: number) => Date.parse(`${localDay(new Date(ms), time.timeZone)}T${format.format(ms)}:00Z`);
  const guesses = [-DAY, DAY].map((delta) => wall - (wallOf(wall + delta) - (wall + delta)));
  const reached = guesses.filter((ms) => wallOf(ms) >= wall);
  return new Date(reached.length ? Math.min(...reached) : Math.max(...guesses));
}

export function nextOccurrence(time: ScheduleTime, after: Date): string | null {
  const step = time.cadence === "weekly" ? 7 : 1;
  const first = Date.parse(time.day);
  const today = Date.parse(localDay(after, time.timeZone));
  let day = first + Math.max(0, Math.floor((today - first) / (DAY * step))) * DAY * step;
  if (time.cadence === "once") day = first;
  let next = occurrence(isoDay(day), time);
  if (next <= after) {
    if (time.cadence === "once") return null;
    next = occurrence(isoDay(day + DAY * step), time);
  }
  return next.toISOString();
}

export function scheduleMoment(at: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "long", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short"
  }).format(new Date(at));
}

export function readSchedule(words: string, now: Date, timeZone: string, clarification?: string):
  { reminder: boolean; title: string; time: ScheduleTime; nextAt: string } | { question: string } | null {
  const text = words.trim().replace(/^please\s+/i, "").replace(/[.!?]+$/, "");
  const reminder = /^remind me\b/i.test(text);
  if (!reminder && !/^(?:every|daily|weekly|repeat)\b/i.test(text)) return null;
  const weekdays = DAYS.join("|");
  const clock = "(?:at\\s+)?(noon|midnight|\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)|\\d{1,2}:\\d{2})";
  const body = text.replace(/^(?:remind me|repeat)\b\s*/i, "");
  // Without a clock, require a comma before the task. "Every Monday we meet"
  // and "Daily builds failed" should reach Rowan.
  const cadencePrefix = `(?:every\\s+(?:${weekdays}|day|week)|daily|weekly)`;
  const repeat = !reminder && new RegExp(`^${cadencePrefix}(?:,|$|\\s+(?:at\\s+\\d|${clock}(?=,|\\s|$)))`, "i").test(body);
  if (!reminder && !repeat) return null;
  const date = `(${weekdays}|today|tomorrow|\\d{4}-\\d{2}-\\d{2})`;
  const repeating = new RegExp(`^(?:every\\s+(${weekdays}|day)|daily)(?:\\s+${clock})?(?=,|\\s|$)`, "i");
  const single = new RegExp(`^(?:on\\s+)?${date}(?:\\s+${clock})?(?=,|\\s|$)|^${clock}(?=,|\\s|$)`, "i");
  const ending = reminder ? new RegExp(`^to\\s+(.+?)\\s+(?:on\\s+)?${date}(?:\\s+${clock})?$`, "i").exec(body) : null;
  const request = ending ? `${ending[2]}${ending[3] ? ` at ${ending[3]}` : ""}, ${ending[1]}` : body;
  const said = repeating.exec(request) ?? (reminder ? single.exec(request) : null);
  // "Remind me what we decided" asks Rowan for information now.
  if (reminder && !said && !/^(?:to\s+|later\b|sometime\b|tonight\b|next\b|at\s+\d|in\s+(?:\d|an?\s+))/i.test(body)) return null;
  const fallback = clarification?.trim().replace(/[.!?]+$/, "");
  const supplied = fallback ? repeating.exec(fallback) ?? single.exec(fallback) : null;
  const answer = supplied?.[0].length === fallback?.length ? supplied : null;
  const schedule = answer ?? said;
  if (!schedule || (fallback && !answer)) return { question: SCHEDULE_QUESTION };
  const repeats = repeating.test(schedule[0]) || (!!said && repeating.test(said[0]));
  const named = (schedule[1] ?? said?.[1])?.toLowerCase();
  const weekday = DAYS.findIndex((day) => day.toLowerCase() === named);
  const cadence = repeat || repeats ? (weekday >= 0 ? "weekly" : "daily") : "once";
  if (repeat && !repeats && weekday < 0) return { question: SCHEDULE_QUESTION };
  const statedClock = schedule[2] ?? schedule[3];
  const clockParts = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(statedClock ?? "");
  let hour = /^noon$/i.test(statedClock ?? "") ? 12 : /^midnight$/i.test(statedClock ?? "") ? 0 : 9;
  const minute = Number(clockParts?.[2] ?? 0);
  if (clockParts) {
    hour = Number(clockParts[1]);
    if (clockParts[3]) {
      if (hour < 1 || hour > 12) return { question: SCHEDULE_QUESTION };
      hour = hour % 12 + (/pm/i.test(clockParts[3]) ? 12 : 0);
    }
    if (hour > 23 || minute > 59) return { question: SCHEDULE_QUESTION };
  }
  let title = (said ? request.slice(said[0].length) : request.replace(/^(?:weekly|every week)\b\s*/i, "")).replace(/^[,\s]+/, "").replace(/^to\s+/i, "");
  if (answer) title = title.replace(/^at\s+\d{1,2}(?:\s*,\s*|$)/i, "");
  if (/^(?:at\b|\d|later\b|sometime\b|next\b|this\b)/i.test(title)) {
    if (!answer) return { question: SCHEDULE_QUESTION };
    if (reminder && !said) title = "";
  }
  if (!title && !reminder) return { question: "What should I do on that schedule? Say the schedule and the work together." };
  title ||= "Reminder";
  const today = Date.parse(localDay(now, timeZone));
  let first = today;
  if (weekday >= 0) first += ((weekday - new Date(today).getUTCDay() + 7) % 7) * DAY;
  else if (named === "tomorrow") first += DAY;
  else if (named && /^\d/.test(named)) {
    first = Date.parse(named);
    if (!Number.isFinite(first) || isoDay(first) !== named) return { question: SCHEDULE_QUESTION };
  }
  const time = { cadence, day: isoDay(first), hour, minute, timeZone } satisfies ScheduleTime;
  const next = nextOccurrence(time, now) ?? (cadence === "once" && (weekday >= 0 || !named)
    ? occurrence(isoDay(first + (weekday >= 0 ? 7 : 1) * DAY), time).toISOString()
    : null);
  // Keep the resolved day for a one-off moved to tomorrow or next week.
  if (next && cadence === "once") time.day = localDay(new Date(next), timeZone);
  return next ? { reminder, title, time, nextAt: next } : { question: SCHEDULE_QUESTION };
}
