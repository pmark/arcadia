/**
 * When the operator will hear back (OPERATOR-VISION "Closing it is easy"):
 * after an answer, who has the work, what happens next and when to expect
 * news; and once that time has passed, that it is late and what Arcadia is
 * doing about it.
 *
 * Pure, and it invents nothing. The only time it gives comes from the host's
 * own records: how long the same role's runs in the same project took
 * lately (ProjectSummary.recentTasks, the last day of finished attempts). With
 * no such run it says plainly that no time is known.
 */
import type { ActiveTask, DecisionCard, PersonaId, ProjectSummary, RecentTask } from "../contract/operator.ts";

export interface HearBack {
  /** "The builder has it." or "Nobody has it until you start it." */
  who: string;
  /** When to expect news, with what that time is based on, or that no time is known. */
  when: string;
  /** The expected time, when one is known (ISO). */
  by?: string;
  /** Set once `by` has passed: says so, and what Arcadia is doing about it. */
  late?: string;
}

type Runs = Pick<ProjectSummary, "recentTasks" | "activeTasks">;

/** "25 min", "2 h", "1 day": whole units, rounded, never "0". */
export function durationWords(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `${hours} h`;
  const days = Math.round(hours / 24);
  return days === 1 ? "1 day" : `${days} days`;
}

/** "3:40 PM", or "Monday 3:40 PM" when it isn't within the next day, in the device's own time unless told otherwise. */
export function clockWords(at: number, now: number, timeZone?: string): string {
  const time = new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });
  if (at - now < 20 * 3600_000) return time;
  return `${new Date(at).toLocaleDateString("en-US", { weekday: "long", timeZone })} ${time}`;
}

/** The middle of how long this crew member's recent runs in this project took, and how many there were; null with none to go on. */
export function typicalRun(project: Runs | null, persona: PersonaId | null): { ms: number; runs: number } | null {
  if (!project || !persona) return null;
  const spans = (project.recentTasks ?? [])
    .filter((task) => task.persona === persona)
    .map((task) => Date.parse(task.endedAt) - Date.parse(task.startedAt))
    .filter((ms) => Number.isFinite(ms) && ms > 0)
    .sort((a, b) => a - b);
  if (spans.length === 0) return null;
  const mid = Math.floor(spans.length / 2);
  return { ms: spans.length % 2 ? spans[mid] : Math.round((spans[mid - 1] + spans[mid]) / 2), runs: spans.length };
}

/**
 * Who does the work, in Zen's words (docs/design/zen/README.md §3.4): a role,
 * never a persona name the operator must learn.
 */
const ROLES: Record<PersonaId, string> = {
  rowan: "Arcadia",
  ellis: "the builder",
  mira: "the investigator",
  nadia: "the critic",
  iris: "the designer",
  sage: "the reviewer",
  quinn: "the checker",
  clara: "the writer",
  vida: "the health check"
};
export const roleOf = (persona: PersonaId): string => ROLES[persona] ?? "Arcadia";
const cap = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** Who is on a task, from the host's own lists. */
export function personaOf(project: Runs | null, taskId: string | null): PersonaId | null {
  if (!project || !taskId) return null;
  const all: (ActiveTask | RecentTask)[] = [...(project.activeTasks ?? []), ...(project.recentTasks ?? [])];
  return all.find((task) => task.id === taskId)?.persona ?? null;
}

const NO_TIME = "No time is known yet: nothing like it has finished here lately. You'll hear when it finishes or needs you.";

/** What Arcadia does about running work that is taking longer than usual (src/loop/tick.ts: the stall check and the run limit). */
export const LATE_RUN_DOING =
  "Arcadia keeps watching it. If it goes quiet, Arcadia stops it and starts it again once; if it goes quiet again or runs far too long, Arcadia stops it and asks you what to do.";

/** The expected time from a start and a typical run, late or not. */
function expected(persona: PersonaId, project: Runs | null, from: number, now: number, timeZone?: string): Omit<HearBack, "who"> {
  const typical = typicalRun(project, persona);
  if (!typical || !Number.isFinite(from)) return { when: NO_TIME };
  const by = from + typical.ms;
  const basis = `${roleOf(persona)}'s ${typical.runs === 1 ? "last run" : `last ${typical.runs} runs`} here took about ${durationWords(typical.ms)}${typical.runs === 1 ? "" : " each"}`;
  const at = clockWords(by, now, timeZone);
  const iso = new Date(by).toISOString();
  if (now <= by) return { when: `Expect news around ${at}: ${basis}.`, by: iso };
  return { when: `News was expected around ${at}: ${basis}.`, by: iso, late: `Late by ${durationWords(now - by)}. ${LATE_RUN_DOING}` };
}

/**
 * After the operator answers a request: who has it now and when to expect
 * news. Null when the answer hands nothing over (an acknowledgement).
 * `from` is when the answer was given.
 */
export function hearBackAfterAnswer(
  card: Pick<DecisionCard, "taskId" | "questionKey">,
  optionId: string | null,
  project: (Runs & Pick<ProjectSummary, "paused">) | null,
  from: number,
  now: number,
  timeZone?: string
): HearBack | null {
  // Choosing the app's opening screen is a preference, even when its card is linked to a task.
  if (optionId === null || card.questionKey === "arcadia.web.landing") return null;
  if (optionId === "later") return { who: "Nobody has it until you start it.", when: "No news is expected until then." };
  if (optionId === "skip") return { who: "Nobody has it now: it is set aside.", when: "No news is expected on it." };
  if (project?.paused) return { who: "Nobody has it while the project is paused.", when: "No time is known: nothing starts until you resume it." };
  const persona = personaOf(project, card.taskId);
  if (!persona) {
    // A Start or setup request: the plan's own first step has no run behind it yet.
    return { who: "Arcadia has it.", when: "No time is known yet: you'll hear when the first step finishes or needs you." };
  }
  // Whether it is late is said on the running work itself (hearBackWhileRunning), which knows it is running.
  const { late: _late, ...soon } = expected(persona, project, from, now, timeZone);
  return { who: `${cap(roleOf(persona))} has it.`, ...soon };
}

/** For work that is running now: who has it and when its news is expected, counted from when it started. */
export function hearBackWhileRunning(task: Pick<ActiveTask, "persona" | "startedAt">, project: Runs | null, now: number, timeZone?: string): HearBack {
  if (!task.persona) return { who: "Arcadia has it.", when: NO_TIME };
  return { who: `${cap(roleOf(task.persona))} has it.`, ...expected(task.persona, project, task.startedAt ? Date.parse(task.startedAt) : NaN, now, timeZone) };
}
