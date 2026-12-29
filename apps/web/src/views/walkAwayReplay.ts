/**
 * M2 · I can walk away (F07 stop and resume, F08 one-utterance capture, F12
 * off duty), rehearsed on the sample projects. Everything here is simulated
 * and deterministic: no capture is stored, nothing is sent, and the only
 * measurement is the reader's own return time inside the open dialog.
 */
import { advanceReplay, missedUrgent, replayEvents, RETURN_MINUTE } from "./focusReplay.ts";

/** One passing idea, said once. Only a Project with capture consent on may keep it. */
export type CaptureAttempt = { at: string; project: string; projectTitle: string; utterance: string; destination: string; revival: string };

export type CaptureResult =
  | { kind: "saved"; at: string; project: string; text: string; destination: string; revival: string }
  | { kind: "refused"; at: string; project: string; reason: string };

/** What the working record held when the session stopped; nothing is written at exit. */
export type ThreadRecord = { hypothesis: string; ruledOut: string[]; evidence: string[]; nextAction: string };

export type EveningEvent = { at: string; project: string; text: string; exception: string | null };

/** The urgent exceptions the operator agreed may reach them off duty. Anything else waits for morning. */
export const AGREED_EXCEPTIONS = ["Customer-facing outage", "Security incident"] as const;

export const WALK_AWAY_STEPS = ["focus", "capture", "refused", "exit", "evening", "resume"] as const;
export type WalkAwayStep = (typeof WALK_AWAY_STEPS)[number];

export const STEP_TIME: Record<WalkAwayStep, string> = {
  focus: "16:30", capture: "16:40", refused: "16:41", exit: "16:52", evening: "18:00–08:00", resume: "09:00 next day"
};

export const STEP_ACTION: Record<Exclude<WalkAwayStep, "focus">, string> = {
  capture: "Say a passing idea",
  refused: "Say an idea for another project",
  exit: "Close the session abruptly",
  evening: "Go off duty for the evening",
  resume: "Come back the next morning"
};

export function captureAttempts(thread: string): CaptureAttempt[] {
  return [
    { at: STEP_TIME.capture, project: "arcadia", projectTitle: "Arcadia", utterance: "Idea: the park switch could remember why it was parked.",
      destination: `Arcadia back burner, beside “${thread}”`, revival: "When PR #12 merges" },
    { at: STEP_TIME.refused, project: "ppn", projectTitle: "Private Practice Now", utterance: "Idea: offer a sliding-scale first session.",
      destination: "Private Practice Now ideas", revival: "Next Private Practice Now planning" }
  ];
}

/** A capture is kept verbatim only where capture consent is on; a refusal keeps no text and says so. */
export function capture(attempt: CaptureAttempt, consent: ReadonlySet<string>): CaptureResult {
  if (!consent.has(attempt.project)) {
    return { kind: "refused", at: attempt.at, project: attempt.projectTitle,
      reason: `Not saved · ${attempt.projectTitle} capture consent is off, so nothing of the idea was kept. Say it again after turning consent on.` };
  }
  return { kind: "saved", at: attempt.at, project: attempt.projectTitle, text: attempt.utterance, destination: attempt.destination, revival: attempt.revival };
}

/** The sample consent: Arcadia captures, Private Practice Now does not. */
export const SAMPLE_CONSENT: ReadonlySet<string> = new Set(["arcadia"]);

export function threadRecord(): ThreadRecord {
  return {
    hypothesis: "PR #12 fails because it conflicts with the loop verbs doc that #13 merged.",
    ruledOut: ["A flaky check: the same test failed on two reruns", "A missing dependency: the lockfile matches main"],
    evidence: ["PR #12 · checks failing · conflicts with main", "PR #13 merged at 03:10 and touched the same doc"],
    nextAction: "Rebase PR #12 on main and rerun its checks."
  };
}

export function eveningEvents(): EveningEvent[] {
  return [
    { at: "19:10", project: "NumberTrek", text: "Checkout checks passed", exception: null },
    { at: "20:30", project: "MIDI Opener", text: "Review asks whether to ship the beta tonight", exception: null },
    { at: "21:05", project: "Arcadia", text: "PR #14 merged to main, so PR #12's base moved again", exception: null },
    { at: "22:15", project: "Private Practice Now", text: "The booking page is down for clients", exception: "Customer-facing outage" }
  ];
}

/** Off duty: only an agreed exception alerts; everything else is held for the morning. */
export function offDuty(events: EveningEvent[]): { alerts: EveningEvent[]; held: EveningEvent[] } {
  const agreed = (event: EveningEvent) => event.exception !== null && (AGREED_EXCEPTIONS as readonly string[]).includes(event.exception);
  return { alerts: events.filter(agreed), held: events.filter((event) => !agreed(event)) };
}

/** What changed while away, in order, marking the changes that touch the resumed thread. */
export function interveningChanges(events: EveningEvent[], threadProject: string): { at: string; text: string; touchesThread: boolean }[] {
  return events.map((event) => ({ at: event.at, text: `${event.project} · ${event.text}`, touchesThread: event.project === threadProject }));
}

/** M1 is rechecked by replaying its 90-minute focus period: one alert shown, none missed. */
export function recheckM1(projects: string[]): { passed: boolean; alerts: number; missed: number } {
  const events = replayEvents(projects);
  let state = { minute: 0, alerts: [] as number[] };
  for (const minute of [15, 30, 45, 60, 75, RETURN_MINUTE]) state = advanceReplay(state, minute, events);
  const missed = missedUrgent(state, events);
  return { passed: state.alerts.length === 1 && missed === 0, alerts: state.alerts.length, missed };
}

/** Run the sample capture, evening and thread checks again before using the M2 proof. */
export function recheckM2(title: string, project: string): boolean {
  const [permitted, privateIdea] = captureAttempts(title);
  const saved = capture(permitted, SAMPLE_CONSENT);
  const refused = capture(privateIdea, SAMPLE_CONSENT);
  const events = eveningEvents();
  const { alerts, held } = offDuty(events);
  const thread = threadRecord();
  return saved.kind === "saved" && saved.text === permitted.utterance && !!saved.destination && !!saved.revival
    && refused.kind === "refused" && !JSON.stringify(refused).includes(privateIdea.utterance)
    && alerts.length === 1 && alerts[0].exception === "Customer-facing outage" && held.length === 3
    && !!thread.hypothesis && thread.ruledOut.length > 0 && thread.evidence.length > 0 && !!thread.nextAction
    && interveningChanges(events, project).some((change) => change.touchesThread);
}

export type Return = { seconds: number; resumed: boolean };

/** Successful returns over attempts in this dialog; no comparable baseline is recorded, so it stays unknown. */
export function returnsLine(returns: Return[]): string {
  if (returns.length === 0) return "Observed time to resume: unknown · returns: none attempted · comparable baseline: unknown";
  const last = returns[returns.length - 1];
  const ok = returns.filter((r) => r.resumed).length;
  return `Observed time to resume: ${last.resumed ? `${last.seconds} s` : "not resumed"} · successful returns: ${ok} of ${returns.length} · comparable baseline: unknown`;
}
