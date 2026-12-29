import { focusAlerts, focusHeldDates, focusRecap, holdFocusCards, type FocusRecap, type FocusRequest, type FocusView } from "./focusFirewall.js";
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

export function readFocus(store: LoopStore, env: NodeJS.ProcessEnv, now: Date): FocusView | null {
  const { focus, cards } = store.readCards();
  if (!focus) return null;
  const { kind, id, project, title, since, returnAt } = focus;
  const order = focusOrder(store, env, now);
  const [alert = null, ...more] = focusAlerts(focus, order, cards);
  return {
    period: { kind, id, project, title, since, returnAt },
    alert,
    ...(more.length ? { more } : {}),
    held: focusHeldDates(focus, order, cards)
  };
}

export function startFocus(store: LoopStore, { minutes, ...target }: FocusRequest, now: Date, beforeStart?: (file: CardsFile) => void): FocusView {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 480) throw new Error("Choose a return within 8 hours.");
  return store.updateCards((file) => {
    if (file.focus) throw new Error("End the current focus before protecting another step.");
    if (activeOffDuty(file, now)) throw new Error("Protected focus can start after your off-duty return time.");
    beforeStart?.(file);
    const period = { ...target, since: now.toISOString(), returnAt: new Date(now.getTime() + minutes * 60_000).toISOString() };
    file.focus = { ...period, lastWatch: null, gaps: [], interrupted: [], held: [] };
    return { period, alert: null, held: [] };
  });
}

/** Park a notice that has its own source record (for example a PR sweep). */
export function holdFocusNotices(store: LoopStore, notices: FocusRecap["held"], now: Date): boolean {
  const current = store.readCards();
  if (activeOffDuty(current, now) || dailyGoalHolds(current, now)) return true;
  if (!current.focus) return false;
  if (!notices.length) return true;
  return store.updateCards((file) => {
    if (activeOffDuty(file, now) || dailyGoalHolds(file, now)) return true;
    const { focus } = file;
    if (!focus) return false;
    const held = new Map((focus.notices ?? []).map((notice) => [notice.id, notice]));
    for (const notice of notices) held.set(notice.id, notice);
    focus.notices = [...held.values()];
    return true;
  });
}

export function finishFocus(store: LoopStore, since: string, env: NodeJS.ProcessEnv, now: Date, beforeEnd?: (file: CardsFile) => void) {
  // The projection reads the cards journal, so compute it outside its write lock.
  const { focus: current, lastFocusRecap } = store.readCards();
  if (!beforeEnd && lastFocusRecap?.since === since) return lastFocusRecap.recap;
  if (!current || current.since !== since) throw new Error("This focus already ended or changed on another device.");
  const snapshot = readWorkSnapshot(store, env, now);
  const order = focusOrder(store, env, now, snapshot);
  const returns = focusReturns(snapshot, since);
  return store.updateCards((file) => {
    if (!beforeEnd && file.lastFocusRecap?.since === since) return file.lastFocusRecap.recap;
    const focus = file.focus;
    if (!focus || focus.since !== since) throw new Error("This focus already ended or changed on another device.");
    beforeEnd?.(file);
    const unanswered = focusAlerts(focus, order, file.cards);
    const urgent = new Set(unanswered.map(({ cardId }) => cardId));
    holdFocusCards(file);
    // A date-only decision was shown as held, so it comes back held, with its date, even if it was asked before this focus.
    const dated = new Map(focusHeldDates(focus, order, file.cards).map(({ cardId, dueAt }) => [cardId, dueAt]));
    focus.held = [...new Set([...focus.held, ...dated.keys()])].filter((id) => !urgent.has(id));
    const recap = focusRecap(file, focus, now.toISOString(), WATCH_GAP_MINUTES * 60_000, WATCH_PROCESS_STARTED_AT);
    for (const entry of recap.held) if (dated.has(entry.id)) entry.dueAt = dated.get(entry.id);
    recap.unanswered = unanswered;
    recap.held.push(...returns.held);
    recap.recordsUnknown = returns.recordsUnknown;
    file.lastFocusRecap = { since, recap };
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
