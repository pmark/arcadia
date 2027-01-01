import { localDay } from "./rails.js";

export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY = 86_400_000;
export const SCHEDULE_QUESTION = "When should it run? Give a weekday, a date, or a time with AM or PM. For repeating work, you can say daily or every Monday.";
/** Asked instead of saving a reminder called just "Reminder" ("remind me Friday"). */
export const REMINDER_SUBJECT_QUESTION = "What should I remind you about? Say it in a few words, like “review the release notes”.";
/** The questions a schedule ask may get back; the operator's next message answers it. */
export const SCHEDULE_QUESTIONS = [SCHEDULE_QUESTION, REMINDER_SUBJECT_QUESTION] as const;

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
  const weekdays = DAYS.join("|");
  const clock = "(?:at\\s+)?(noon|midnight|\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)|\\d{1,2}:\\d{2})";
  const date = `(${weekdays}|today|tomorrow|\\d{4}-\\d{2}-\\d{2})`;
  const ordered = new RegExp(`^${date}(?:\\s+${clock})?,\\s+(?:please\\s+)?remind me(?:\\s+(.*))?$`, "i");
  const raw = words.trim().replace(/^please\s+/i, "").replace(/[.!?]+$/, "");
  const dateFirst = ordered.exec(raw);
  const text = dateFirst ? `remind me ${dateFirst[1]}${dateFirst[2] ? ` at ${dateFirst[2]}` : ""}, ${dateFirst[3] ?? ""}` : raw;
  const reminder = /^remind me\b/i.test(text);
  if (!reminder && !/^(?:every|daily|weekly|repeat)\b/i.test(text)) return null;
  const body = text.replace(/^(?:remind me|repeat)\b\s*/i, "");
  // Without a clock, require a comma before the task. "Every Monday we meet"
  // and "Daily builds failed" should reach Rowan.
  const cadencePrefix = `(?:every\\s+(?:${weekdays}|day|week)|daily|weekly)`;
  const repeat = !reminder && new RegExp(`^${cadencePrefix}(?:,|$|\\s+(?:at\\s+\\d|${clock}(?=,|\\s|$)))`, "i").test(body);
  if (!reminder && !repeat) return null;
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
    // "Remind me later to call Sam", answered "Friday at 4 pm": keep "call Sam".
    if (reminder && !said) title = /\bto\s+(.+)$/i.exec(title)?.[1] ?? "";
  }
  if (!title) return { question: reminder ? REMINDER_SUBJECT_QUESTION : "What should I do on that schedule? Say the schedule and the work together." };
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

export type ScheduleRead = NonNullable<ReturnType<typeof readSchedule>>;

/** Words that may lead a request inside a sentence: "and", "also", "can you", "please". */
const LEAD = /^(?:(?:and|also|then|plus|oh|ok(?:ay)?|so|lastly|finally|last)\b[\s,:]*|(?:(?:can|could|would|will) you|i(?:'d| would) like you to|i need you to|please)\b\s*)+/i;
/** "remind me" where a request starts: after a comma, "and", "can you" or "please"; never "that will remind me". */
const REMIND_INSIDE = /(?:[,;:]\s*|\s(?:and|also|then|plus)\s+|\b(?:can|could|would|will) you\s+(?:please\s+)?|\bplease\s+)(?=remind me\b)/i;

/** One message's clauses: its lines, numbered or bulleted items and sentences, each without its leading "and" or "can you". */
export function scheduleClauses(text: string): string[] {
  return text
    .split(/\n+|(?:^|\s)\(?\d{1,2}[.)]\s+|(?:^|\s)[-*•]\s+|(?<=[.!?;])\s+/)
    .map((piece) => (piece ?? "").trim().replace(LEAD, "").trim())
    .filter(Boolean)
    .map((piece) => {
      const inside = REMIND_INSIDE.exec(piece);
      return inside && !/^remind me\b/i.test(piece) ? piece.slice(inside.index + inside[0].length) : piece;
    });
}

/**
 * Every reminder or repeating job the operator asked for in one message, each
 * with the words that ask for it. The whole message first, as when it is said
 * alone; otherwise each clause, so "1) fix X 2) remind me Friday at 3 pm to Y"
 * saves Y and leaves "fix X" for Rowan. Ordinary words ("every Monday we
 * meet") ask for nothing.
 */
export function scheduleAsks(text: string, now: Date, timeZone: string): { words: string; read: ScheduleRead }[] {
  const whole = readSchedule(text, now, timeZone);
  if (whole) return [{ words: text, read: whole }];
  const asks: { words: string; read: ScheduleRead }[] = [];
  for (const words of scheduleClauses(text)) {
    if (words === text.trim()) continue;
    const read = readSchedule(words, now, timeZone);
    if (read && !asks.some((ask) => ask.words === words)) asks.push({ words, read });
  }
  return asks;
}

/**
 * The operator's answer to the one question a schedule ask got, read with the
 * ask it answers: a time for SCHEDULE_QUESTION, or what a reminder is about for
 * REMINDER_SUBJECT_QUESTION. Null when the answer isn't one, so it reaches Rowan.
 * index is the ask's place in its message, which keeps its request id.
 */
export function scheduleFollowUp(question: string, originalWords: string, answer: string, now: Date, timeZone: string):
  { words: string; clarification?: string; index: number } | null {
  const asks = scheduleAsks(originalWords, now, timeZone);
  const index = asks.findIndex(({ read }) => "question" in read && read.question === question);
  if (question === SCHEDULE_QUESTION) {
    if (index < 0) return null;
    const read = readSchedule(asks[index].words, now, timeZone, answer);
    // A time that leaves the reminder without a subject still counts: the reply asks what about.
    return read && ("time" in read || read.question === REMINDER_SUBJECT_QUESTION) ? { words: asks[index].words, clarification: answer, index } : null;
  }
  if (question !== REMINDER_SUBJECT_QUESTION) return null;
  const subject = answer.trim().replace(/[.!]+$/, "").replace(/^(?:to|about)\s+/i, "").trim();
  if (!subject || /\?$/.test(subject) || subject.split(/\s+/).length > 15 || /^(?:no|nope|never\s*mind|cancel|forget it|stop|don't)\b/i.test(subject)) return null;
  // Asked after a time was clarified ("remind me later", then "Friday at 4 pm"), the original words are that time.
  const base = index >= 0 ? asks[index].words : `remind me ${originalWords}`;
  const words = `${base.trim().replace(/[.!?,\s]+$/, "")} to ${subject}`;
  const read = readSchedule(words, now, timeZone);
  return read && "time" in read ? { words, index: Math.max(index, 0) } : null;
}
