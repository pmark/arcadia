export const RETURN_MINUTE = 90;
export const COVERAGE_GAP = { from: 60, to: 75 };

export type ReplayEvent = { at: number; project: string; text: string } & (
  | { kind: "result" | "blocker" }
  | { kind: "decision"; due: number }
);

export function replayEvents(projects: string[]): ReplayEvent[] {
  return [
    { at: 15, project: projects[0], kind: "result", text: "Checks passed" },
    { at: 30, project: projects[1], kind: "blocker", text: "Review can wait until return" },
    { at: 45, project: projects[2], kind: "decision", text: "Choose whether to keep the review slot", due: 55 },
  ];
}

export const replayCommitments = [
  { title: "Run the release checks", agent: "Quinn", wake: "When checks finish" },
  { title: "Review the draft", agent: "Sage", wake: "At the operator’s return" },
  { title: "Hold the review slot", agent: "Rowan", wake: "When a decision is due before return" },
];

export type ReplayState = { minute: number; alerts: number[] };

/** Route only decisions that would expire before return and can still be acted on. */
export function advanceReplay(state: ReplayState, minute: number, events: ReplayEvent[]): ReplayState {
  return {
    minute,
    alerts: [...state.alerts, ...events.flatMap((event, index) =>
      event.kind === "decision" && event.at > state.minute && event.at <= minute && minute < event.due && event.due < RETURN_MINUTE
        ? [index] : [])],
  };
}

export function missedUrgent(state: ReplayState, events: ReplayEvent[]): number {
  return events.filter((event, index) => event.kind === "decision" && event.due < RETURN_MINUTE
    && event.due <= state.minute && !state.alerts.includes(index)).length;
}
