export const replayWindows = {
  shortened: { stopAt: "09:45", naturalBreak: 25 },
  phone: { stopAt: "09:05", naturalBreak: 3 },
} as const;

type Window = keyof typeof replayWindows;
export const suggestedResult = "Confirm the next step on Arcadia’s PR #12";

type Goal = { result: string; stopAt?: string };

export const displacedWork = [
  { project: "Private Practice Now", work: "Review the intake wording", returnAt: "When the revised draft is ready" },
  { project: "MIDI Opener", work: "Run the full beta walkthrough", returnAt: "At the next desktop work block" },
  { project: "NumberTrek", work: "Review the next lesson outline", returnAt: "At tomorrow’s planning check-in" },
];

export const breakDecisions = [
  { id: "review-slot", project: "MIDI Opener", topic: "Beta review slot", question: "Keep the beta review slot?",
    reason: "The reviewer needs to know which build to prepare.", deadline: "11:00 today",
    options: [
      { label: "Keep the slot", consequence: "The reviewer prepares the current build." },
      { label: "Release the slot", consequence: "The reviewer can take other work. A later review needs a new slot." },
    ],
    returnAt: "at the 10:30 check-in, before the slot expires at 11:00.",
  },
  { id: "lesson-scope", project: "NumberTrek", topic: "Lesson review scope", question: "Include the extra puzzle in the lesson review?",
    reason: "The reviewer needs a fixed scope before starting the review.", deadline: "14:00 today",
    options: [
      { label: "Include the puzzle", consequence: "The reviewer checks the puzzle with the core lesson." },
      { label: "Review the core lesson", consequence: "The puzzle stays in the draft for a later review." },
    ],
    returnAt: "when the revised outline arrives, or at 13:30 if it is still waiting.",
  },
] as const;

type Decision = (typeof breakDecisions)[number];
type Answer = 0 | 1 | "defer";
export type Day = {
  goal: Goal | null;
  naturalBreak: number;
  phase: "focus" | "break" | "check" | "stopped";
  answers: Partial<Record<Decision["id"], Answer>>;
  metGoal: boolean;
};

export function startDay(window: Window, goal: Goal | null = { result: suggestedResult, stopAt: replayWindows[window].stopAt }): Day {
  let naturalBreak: number = replayWindows[window].naturalBreak;
  if (goal?.stopAt) {
    const [hours, minutes] = goal.stopAt.split(":").map(Number);
    naturalBreak = Math.min(naturalBreak, (hours - 9) * 60 + minutes - 1);
  }
  return { goal, naturalBreak, phase: "focus", answers: {}, metGoal: false };
}

export function advanceDay(day: Day): Day {
  if (day.phase === "focus") return { ...day, phase: day.naturalBreak > 0 ? "break" : "check" };
  if (day.phase === "break") return { ...day, phase: "check" };
  return day;
}

export function answerDecision(day: Day, id: Decision["id"], answer: Answer): Day {
  if (day.phase !== "break" || day.answers[id] !== undefined) return day;
  return { ...day, answers: { ...day.answers, [id]: answer } };
}

export function stopDay(day: Day, confirmedGoal: boolean): Day {
  if (day.phase === "stopped") return day;
  return { ...day, phase: "stopped", metGoal: day.phase === "check" && day.goal !== null && confirmedGoal };
}

export function decisionSummary(decision: Decision, answer: Answer | undefined): string {
  if (answer === undefined) return `Unanswered. Returns ${decision.returnAt}`;
  if (answer === "defer") return `Deferred. Returns ${decision.returnAt}`;
  const { label, consequence } = decision.options[answer];
  return `${label}. ${consequence}`;
}

/** Replay both sample windows again before using the M3 proof: a decision resolved, one deferred, and a stop that meets the goal. */
export function recheckM3(): boolean {
  const [slot, scope] = breakDecisions;
  const shortened = stopDay(advanceDay(answerDecision(answerDecision(advanceDay(startDay("shortened")), slot.id, 0), scope.id, "defer")), true);
  const phone = stopDay(advanceDay(advanceDay(startDay("phone"))), true);
  const early = stopDay(startDay("phone"), true);
  return shortened.metGoal && shortened.answers[slot.id] === 0 && shortened.answers[scope.id] === "defer"
    && phone.metGoal && Object.keys(phone.answers).length === 0 && !early.metGoal;
}
