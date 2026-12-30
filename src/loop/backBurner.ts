/**
 * The Focus Board's back burner (docs/design/back-burner/README.md): a
 * parked step carries how it comes back, and Arcadia brings it back.
 *
 * Pure: no files, no clock, no Node. The loop (board refresh, the mark verb)
 * and the Operator app's sample source share these rules, so both behave the
 * same way.
 */

/** How a parked step comes back. A closed set: no free-form tags. */
export type ParkWake =
  /** On a date: `on` is the instant that day starts in the operator's zone (ISO 8601). */
  | { kind: "date"; on: string }
  /** After another step of the board is done (or removed, or let go). */
  | { kind: "after"; step: string }
  /** When its Project is quiet: nothing running or waiting on the operator, and at most QUIET_OPEN open steps. */
  | { kind: "room" }
  /** Never by itself; its age shows, and the stir (later) asks about it. */
  | { kind: "someday" };

export const PARK_WAKE_KINDS = ["date", "after", "room", "someday"] as const;

export interface BoardParked {
  at: string;
  by: "operator" | "arcadia";
  wake: ParkWake;
  /** One line on why, optional. */
  why?: string;
  /** Set when the operator sent this step's message: who it waits for, and the part (0-based) that sent it. Not a postponement. */
  waitingOn?: ParkWaiting;
  /** Set aside with its group (setAside.ts): a launch or project handled elsewhere, or a plan set aside or replaced. Not a postponement. */
  aside?: import("./setAside.js").BoardAside;
}

/** Whose reply a step waits for, and the part (0-based) whose message was sent. */
export interface ParkWaiting {
  who: string;
  part: number;
}

/** Why a step came back, shown for a day after it does. */
export interface BoardCameBack {
  at: string;
  why: string;
  /** When its one return ping was taken to be sent (returns.ts); never sent twice for the same return. */
  pingedAt?: string;
  /** Set when it came back from waiting for a reply: whose, and to which part's message. */
  waitingOn?: ParkWaiting;
}

/** A Project is quiet with this many open (unparked) steps or fewer. */
export const QUIET_OPEN = 2;
/** The longest a why may be. */
export const MAX_PARK_WHY = 200;

/** The step fields these rules read and write. */
export interface ParkableStep {
  code: string;
  project: string;
  title: string;
  doneAt?: string | null;
  doneBy?: string | null;
  parked?: BoardParked | null;
  parkedTimes?: number;
  cameBack?: BoardCameBack | null;
  letGo?: { at: string; why?: string } | null;
}

/** The task facts these rules need, when a step has been launched. */
export interface ParkTask {
  status: string;
}

/** What a park needs to know about the board's live state. */
export interface ParkFacts<S> {
  /** A step counts as done: its own mark, or its task finished with nothing to merge. */
  done: (s: S) => boolean;
  /** A step's task is at work or waiting on the operator. */
  busy: (s: S) => boolean;
}

/** Group mates that park with a step: the same Project and group, open, unparked and not busy. */
export function groupMatesOf<S extends ParkableStep & { group: string }>(step: S, steps: S[], facts: ParkFacts<S>): S[] {
  return steps.filter((s) => s !== step && s.project === step.project && s.group === step.group && !s.parked && !facts.done(s) && !facts.busy(s));
}

/** A Project is quiet: nothing busy and at most QUIET_OPEN open, unparked steps (not counting `except`). */
export function projectQuiet<S extends ParkableStep>(project: string, steps: S[], facts: ParkFacts<S>, except: S[] = []): boolean {
  const open = steps.filter((s) => s.project === project && !except.includes(s) && !s.parked && !facts.done(s));
  return !open.some((s) => facts.busy(s)) && open.length <= QUIET_OPEN;
}

/**
 * Checks a park request and says which steps it parks: the step, and with
 * `group` its group mates. Returns the reason it can't be parked, or the
 * steps. Nothing is written until every step passes. A busy step can't be
 * parked: its card would be hidden while it still asks.
 */
export function planPark<S extends ParkableStep & { group: string }>(step: S, wake: unknown, group: boolean, steps: S[], facts: ParkFacts<S>, task: ParkTask | undefined, now?: Date): { refusal: string } | { steps: S[] } {
  if (step.doneAt || facts.done(step)) return { refusal: `${step.code} is done; there's nothing to park.` };
  if (task?.status === "running") return { refusal: `${step.code} is running. Park it once its worker stops.` };
  if (task?.status === "needs-you") return { refusal: `${step.code} is waiting on your answer. Answer its card first.` };
  const shape = wakeRefusal(wake);
  if (shape) return { refusal: shape };
  const parking = [step, ...(group ? groupMatesOf(step, steps, facts) : [])];
  const w = wake as ParkWake;
  // A date already past would bring it back on the next look.
  if (w.kind === "date" && now !== undefined && Date.parse(w.on) <= now.getTime()) return { refusal: "That date has passed; choose a later one." };
  if (w.kind === "after") {
    const target = steps.find((s) => s.code.toUpperCase() === w.step.toUpperCase() && s.project === step.project);
    if (!target) return { refusal: `There's no step ${w.step} in this project to wait for.` };
    if (parking.includes(target)) return { refusal: parking.length > 1 ? `${target.code} is in the group being parked; choose a step outside it.` : "A step can't wait on itself." };
    if (facts.done(target)) return { refusal: `${target.code} is already done; choose another way back.` };
    // Two parked steps waiting on each other would never come back.
    if (target.parked) return { refusal: `${target.code} is on the back burner itself; choose a step that's moving.` };
  }
  if (w.kind === "room" && projectQuiet(step.project, steps, facts, parking)) {
    return { refusal: "Its project is already quiet, so it would come back at once. Choose another way back." };
  }
  return { steps: parking };
}

/** Checks a wake's shape (it comes from a request body). Returns the reason it's wrong, or null. */
export function wakeRefusal(wake: unknown): string | null {
  if (typeof wake !== "object" || wake === null) return "Choose how it comes back: on a date, after another step, when there's room, or someday.";
  const w = wake as Record<string, unknown>;
  switch (w.kind) {
    case "date":
      return typeof w.on === "string" && w.on.length <= 40 && !Number.isNaN(Date.parse(w.on)) ? null : "The date to bring it back on isn't a date.";
    case "after":
      return typeof w.step === "string" && /^[A-Za-z0-9][A-Za-z0-9-]{0,23}$/.test(w.step) ? null : "Name the step it waits for.";
    case "room":
    case "someday":
      return null;
    default:
      return "Choose how it comes back: on a date, after another step, when there's room, or someday.";
  }
}

/** Parks a step. Waiting for someone's reply is not putting it off, so it doesn't count as a time parked. Mutates it. */
export function park<S extends ParkableStep>(step: S, wake: ParkWake, why: string | undefined, by: "operator" | "arcadia", at: string, waitingOn?: ParkWaiting): S {
  const clean: ParkWake = wake.kind === "date" ? { kind: "date", on: new Date(wake.on).toISOString() } : wake.kind === "after" ? { kind: "after", step: wake.step } : { kind: wake.kind };
  const line = why?.replace(/\s+/g, " ").trim().slice(0, MAX_PARK_WHY);
  step.parked = { at, by, wake: clean, ...(line ? { why: line } : {}), ...(waitingOn ? { waitingOn: { who: waitingOn.who, part: waitingOn.part } } : {}) };
  if (!waitingOn) step.parkedTimes = (step.parkedTimes ?? 0) + 1;
  delete step.cameBack;
  return step;
}

/**
 * Checks a "sent it" request: the part must carry a prepared message and be
 * ticked (already, or by this same change: `ticked`), and the wait needs a day to check back. Returns who it waits for, or the reason it's refused.
 */
export function planWaiting(step: { code: string; instructions?: readonly { message?: { to: string } }[] }, part: unknown, wake: unknown, group: boolean, ticked: boolean): { refusal: string } | { waitingOn: ParkWaiting } {
  const message = Number.isInteger(part) ? step.instructions?.[part as number]?.message : undefined;
  if (!message) return { refusal: `${step.code} has no message on that part, so there's no reply to wait for.` };
  if (!ticked) return { refusal: `Tick that part of ${step.code} with it: only a message that was sent has a reply to wait for.` };
  if ((wake as { kind?: unknown } | null)?.kind !== "date") return { refusal: "Choose the day to check back for a reply." };
  if (group) return { refusal: "Waiting for a reply parks one step, not its group." };
  return { waitingOn: { who: message.to, part: part as number } };
}

/** One line of a step, as far as waiting for a reply to it goes. */
interface WaitLine {
  text: string;
  message?: { to: string; body: string } | undefined;
}

/**
 * Keeps a wait for a reply on the message that was sent when the step's lines
 * are rewritten. The message may have moved to another part, which stays
 * ticked: it went. When it is gone or different, the wait no longer matches
 * what the step says, so the step comes back quietly for a look. A part the
 * operator had unticked was not sent after all, so nothing waits on it. Call it
 * after the new lines and ticks are in place, with the lines and ticks from
 * before. Mutates the step.
 */
export function followWait<S extends ParkableStep & { instructions?: WaitLine[]; checked?: number[] }>(step: S, before: { instructions?: readonly WaitLine[]; checked?: readonly number[] }, at: string): void {
  const waiting = step.parked?.waitingOn ?? step.cameBack?.waitingOn;
  if (!waiting) return;
  if (!before.checked?.includes(waiting.part)) {
    delete step.parked?.waitingOn;
    delete step.cameBack?.waitingOn;
    return;
  }
  const sent = before.instructions?.[waiting.part];
  const same = (line: WaitLine | undefined) => !!sent?.message && line?.text === sent.text && line.message?.to === sent.message.to && line.message.body === sent.message.body;
  const after = step.instructions ?? [];
  const part = same(after[waiting.part]) ? waiting.part : after.findIndex(same);
  if (part !== -1) {
    waiting.part = part;
    step.checked = [...new Set([...(step.checked ?? []), part])].sort((a, b) => a - b);
  } else if (step.parked?.waitingOn) {
    delete step.parked;
    // The operator is told on the step itself, not with a ping.
    step.cameBack = { at, why: `It was rewritten while waiting for ${waiting.who}.`, pingedAt: at };
  } else delete step.cameBack?.waitingOn;
}

/** Brings a parked step back by hand. Mutates it. */
export function bringBack<S extends ParkableStep>(step: S): S {
  delete step.parked;
  delete step.cameBack;
  return step;
}

/** Lets a step go: it moves to Done as "let go", with its reason. Undone by marking it not done. Mutates it. */
export function letGo<S extends ParkableStep>(step: S, why: string | undefined, at: string): S {
  const line = why?.replace(/\s+/g, " ").trim().slice(0, MAX_PARK_WHY);
  delete step.parked;
  delete step.cameBack;
  step.letGo = { at, ...(line ? { why: line } : {}) };
  step.doneAt = at;
  step.doneBy = "let-go";
  return step;
}

/**
 * Why a parked step should come back now, or null while it waits.
 * `done` says whether another step counts as done (its own mark, or its task's).
 */
export function wakeReason<S extends ParkableStep>(step: S, steps: S[], now: Date, done: (s: S) => boolean, running: (s: S) => boolean): string | null {
  const parked = step.parked;
  if (!parked) return null;
  const wake = parked.wake;
  switch (wake.kind) {
    case "date":
      if (now.getTime() < Date.parse(wake.on)) return null;
      return parked.waitingOn ? `Time to see if ${parked.waitingOn.who} replied.` : "Its date came.";
    case "after": {
      const target = steps.find((s) => s.code.toUpperCase() === wake.step.toUpperCase());
      // An "after" never waits on nothing: a removed or let-go target brings the step back too.
      if (!target) return `${wake.step} was removed.`;
      if (target.letGo) return `${target.code} was let go.`;
      return done(target) ? `${target.code} is done.` : null;
    }
    case "room": {
      const open = steps.filter((s) => s.project === step.project && s !== step && !s.parked && !done(s));
      if (open.some((s) => running(s))) return null;
      return open.length <= QUIET_OPEN ? "Its project went quiet." : null;
    }
    case "someday":
      return null;
  }
}

/**
 * Brings back every parked step whose time came. Mutates the steps; returns
 * the codes that came back. Run on each board refresh.
 */
export function wakeParked<S extends ParkableStep>(
  steps: S[], now: Date, done: (s: S) => boolean, running: (s: S) => boolean,
  canWake: (step: S) => boolean = () => true
): string[] {
  const at = now.toISOString();
  // Decide from one picture of the board, so the order of the steps doesn't change who wakes.
  // A parked step that got done meanwhile (its pull request merged) just leaves the shelf: it's in Done now.
  for (const step of steps) if (step.parked && done(step)) delete step.parked;
  const due = steps.filter(canWake).map((step) => [step, wakeReason(step, steps, now, done, running)] as const).filter(([, why]) => why !== null);
  for (const [step, why] of due) {
    const waitingOn = step.parked?.waitingOn;
    delete step.parked;
    step.cameBack = { at, why: why!, ...(waitingOn ? { waitingOn } : {}) };
  }
  return due.map(([step]) => step.code);
}

/** The row's short words for how a step comes back: "Thu", "Sat 19", "Jan 5", "after NT-8", "when quiet", "34d". */
export function wakeWords(parked: BoardParked, now: Date, timeZone?: string): string {
  const wake = parked.wake;
  switch (wake.kind) {
    case "date": {
      const on = new Date(wake.on);
      const days = (on.getTime() - now.getTime()) / 86_400_000;
      const zone = timeZone ? { timeZone } : {};
      const weekday = on.toLocaleDateString("en-US", { weekday: "short", ...zone });
      if (days < 6) return weekday;
      if (days < 28) return `${weekday} ${on.toLocaleDateString("en-US", { day: "numeric", ...zone })}`;
      return on.toLocaleDateString("en-US", { month: "short", day: "numeric", ...zone });
    }
    case "after":
      return `after ${wake.step}`;
    case "room":
      return "when quiet";
    case "someday":
      return `${ageDays(parked, now)}d`;
  }
}

/** Whole days since it was parked. */
export function ageDays(parked: BoardParked, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - Date.parse(parked.at)) / 86_400_000));
}

/** A Someday step this old is due a stir: its row dims and says so. */
export const STIR_DAYS = 30;

/** Whether a step came back recently enough to wear its "Back" mark (a day). */
export function cameBackRecently(step: ParkableStep, now: Date): boolean {
  return !!step.cameBack && now.getTime() - Date.parse(step.cameBack.at) < 86_400_000;
}

/** Shelf order: dates by day, then afters, then room, then someday oldest first. */
export function shelfOrder(a: BoardParked, b: BoardParked): number {
  const rank = (p: BoardParked) => PARK_WAKE_KINDS.indexOf(p.wake.kind);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (a.wake.kind === "date" && b.wake.kind === "date") return Date.parse(a.wake.on) - Date.parse(b.wake.on);
  return Date.parse(a.at) - Date.parse(b.at);
}
