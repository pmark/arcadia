import { activeFocus, focusAlerts, focusHeldDates, focusRecap, holdFocusCards, type FocusInterruptionChange, type FocusRecap, type FocusSubject, type FocusView } from "./focusFirewall.js";
import { WATCH_GAP_MINUTES, WATCH_PROCESS_STARTED_AT, type CardsFile, type LoopStore } from "./store.js";
import { triage, triageFacts, triageLevels, triageOn } from "./triage.js";
import { rankReadyWork } from "./workPriority.js";
import { readWorkSnapshot, workSnapshotReads } from "./workSnapshot.js";
import { dailyGoalHolds } from "./dailyGoal.js";
import { activeOffDuty } from "./offDuty.js";
import { offerDecisionBreak } from "./decisionBreak.js";

type Snapshot = ReturnType<typeof readWorkSnapshot>;

export function focusOrder(store: LoopStore, env: NodeJS.ProcessEnv, now: Date, snapshot = readWorkSnapshot(store, env, now)) {
  const { projects, historyReadable } = snapshot;
  const pass = triageOn(store) ? triage(snapshot, triageFacts(snapshot)) : null;
  return rankReadyWork(projects.flatMap((project) => project.items), projects.flatMap((project) => project.served),
    historyReadable, pass ? triageLevels(pass) : undefined).ranked;
}

export function readFocus(store: LoopStore, env: NodeJS.ProcessEnv, now: Date, visionText: (focus: FocusSubject) => string | undefined): FocusView | null {
  const { focus, cards } = store.readCards();
  if (!focus) return null;
  const { kind, id, project, title, since, returnAt } = focus;
  const period = kind === "creative"
    ? { kind, id, project, title, since, returnAt, vision: focus.vision }
    : { kind, id, project, title, since, returnAt };
  const vision = visionText(focus);
  if (!activeFocus(focus, now)) return { period, vision, scheduled: true, alert: null };
  const order = focusOrder(store, env, now);
  const [alert = null, ...more] = focusAlerts(focus, order, cards);
  const dismissed = Object.entries(focus.interruptionChoices ?? {}).filter(([, choice]) => choice.reason === null).map(([id]) => id);
  return {
    period,
    ...(vision ? { vision } : {}),
    alert,
    ...(more.length ? { more } : {}),
    held: focusHeldDates(focus, order, cards),
    ...(dismissed.length ? { dismissed } : {})
  };
}

export function startFocus(store: LoopStore, { minutes, ...target }: FocusSubject & { minutes: number }, now: Date, beforeStart?: (file: CardsFile) => void, starts = now): FocusView {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 480) throw new Error("Choose a return within 8 hours.");
  return store.updateCards((file) => {
    if (file.focus) throw new Error("End the current focus or cancel the reservation before protecting more time.");
    if (activeOffDuty(file, starts)) throw new Error("Protected focus can start after your off-duty return time.");
    beforeStart?.(file);
    const period = { ...target, since: starts.toISOString(), returnAt: new Date(starts.getTime() + minutes * 60_000).toISOString() };
    file.focus = { ...period, lastWatch: null, gaps: [], interrupted: [], held: [] };
    return { period, alert: null, held: [], ...(starts > now ? { scheduled: true } : {}) };
  });
}

/** Park a notice that has its own source record (for example a PR sweep). */
export function holdFocusNotices(store: LoopStore, notices: FocusRecap["held"], now: Date): boolean {
  const current = store.readCards();
  if (activeOffDuty(current, now) || dailyGoalHolds(current, now)) return true;
  if (!activeFocus(current.focus, now)) return false;
  if (!notices.length) return true;
  return store.updateCards((file) => {
    if (activeOffDuty(file, now) || dailyGoalHolds(file, now)) return true;
    const focus = activeFocus(file.focus, now);
    if (!focus) return false;
    const held = new Map((focus.notices ?? []).map((notice) => [notice.id, notice]));
    for (const notice of notices) held.set(notice.id, notice);
    focus.notices = [...held.values()];
    return true;
  });
}

export function changeFocusInterruption(store: LoopStore, env: NodeJS.ProcessEnv, now: Date, change: FocusInterruptionChange): void {
  const reason = change.reason === null ? null : change.reason.trim();
  if (reason !== null && (!reason || reason.length > 200)) throw new Error("Write the corrected reason in 200 characters or fewer.");
  const order = focusOrder(store, env, now);
  store.updateCards((file) => {
    const focus = activeFocus(file.focus, now);
    if (focus?.kind !== "creative" || focus.since !== change.since || focus.id !== change.id) throw new Error("This creative block ended or changed.");
    if (!focusAlerts(focus, order, file.cards).some(({ cardId }) => cardId === change.cardId)) {
      throw new Error("This interruption is no longer shown. Check the current decisions.");
    }
    (focus.interruptionChoices ??= {})[change.cardId] = { reason };
  });
}

export function finishFocus(store: LoopStore, since: string, env: NodeJS.ProcessEnv, now: Date, beforeEnd?: (file: CardsFile) => void, id?: string) {
  // The projection reads the cards journal, so compute it outside its write lock.
  const { focus: current, lastFocusRecap } = store.readCards();
  const replay = (record: CardsFile["lastFocusRecap"]) => !beforeEnd && record?.since === since && record.id === id ? record.recap : undefined;
  const matches = (focus: CardsFile["focus"]) => focus && focus.since === since && (focus.kind !== "creative" || focus.id === id);
  const saved = replay(lastFocusRecap);
  if (saved) return saved;
  if (!matches(current)) throw new Error("This focus already ended or changed on another device.");
  if (!beforeEnd && !activeFocus(current, now)) return store.updateCards((file) => {
    const saved = replay(file.lastFocusRecap);
    if (saved) return saved;
    if (!matches(file.focus)) throw new Error("This reservation already changed on another device.");
    const recap = { held: [], gaps: [] };
    file.lastFocusRecap = { since, id, recap };
    delete file.focus;
    return recap;
  });
  const snapshot = readWorkSnapshot(store, env, now);
  const order = focusOrder(store, env, now, snapshot);
  const returns = focusReturns(snapshot, since);
  return store.updateCards((file) => {
    const saved = replay(file.lastFocusRecap);
    if (saved) return saved;
    const focus = file.focus;
    if (!focus || !matches(focus)) throw new Error("This focus already ended or changed on another device.");
    beforeEnd?.(file);
    const unanswered = focusAlerts(focus, order, file.cards);
    const urgent = new Set(unanswered.map(({ cardId }) => cardId));
    holdFocusCards(file, now);
    // A date-only decision was shown as held, so it comes back held, with its date, even if it was asked before this focus.
    const dated = new Map(focusHeldDates(focus, order, file.cards).map(({ cardId, dueAt }) => [cardId, dueAt]));
    const dismissed = Object.entries(focus.interruptionChoices ?? {}).filter(([, choice]) => choice.reason === null).map(([id]) => id);
    focus.held = [...new Set([...focus.held, ...dated.keys(), ...dismissed])].filter((id) => !urgent.has(id));
    const recap = focusRecap(file, focus, now.toISOString(), WATCH_GAP_MINUTES * 60_000, WATCH_PROCESS_STARTED_AT);
    for (const entry of recap.held) if (dated.has(entry.id)) entry.dueAt = dated.get(entry.id);
    recap.unanswered = unanswered;
    recap.held.push(...returns.held);
    recap.recordsUnknown = returns.recordsUnknown;
    file.lastFocusRecap = { since, id, recap };
    delete file.focus;
    // The end of a focus is a natural break: what can wait is offered together in the app, with no ping of its own.
    offerDecisionBreak(file, "focus-ended", `focus-ended:${since}`, order, now);
    return recap;
  });
}

function focusReturns(snapshot: Snapshot, since: string) {
  const reads = snapshot[workSnapshotReads];
  const cameBack = (entry: { cameBack?: { at: string } | null }) => entry.cameBack && entry.cameBack.at >= since;
  const held: FocusRecap["held"] = [];
  let recordsUnknown = reads.portfolio.state !== "fresh";
  for (const { slug, project, board } of reads.projects) {
    if (board.state !== "fresh" || (project.state !== "fresh" && project.state !== "missing")) recordsUnknown = true;
    for (const step of board.state === "fresh" ? board.value ?? [] : []) {
      if (cameBack(step)) held.push({ id: `return:step:${step.code}`, title: `Back from the back burner: ${step.title}`, project: slug });
    }
    for (const plan of project.state === "fresh" ? project.value?.plans ?? [] : []) {
      if (cameBack(plan)) held.push({ id: `return:plan:${slug}:${plan.id}`, title: `Back from the back burner: ${plan.title}`, project: slug });
    }
  }
  return { held, recordsUnknown };
}
