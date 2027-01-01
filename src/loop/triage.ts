/**
 * One triage pass over everything the loop knows (docs/loop.md, "Triage").
 *
 * Each open thing in the work snapshot gets one verdict, from four questions:
 * who can act, how urgent it is, how important it is, and so what happens.
 * The pass is a pure projection: it reads the snapshot and the records behind
 * it, starts nothing, answers nothing, sends nothing and allows nothing. The
 * screens draw its list and never judge again.
 *
 * Importance comes from the North Star (finished work reaching customers):
 *
 *   1  a customer or money is being harmed now   (no source reports this yet)
 *   2  stops a release reaching customers
 *   3  stops other work
 *   4  would be good
 *
 * A level is only given on evidence. Where the records can't say what an
 * item holds up, the level is null and the reason says so; it is never
 * guessed down to 4. An item whose records couldn't be read gets the verdict
 * "unread", and nothing built on this list may then say all clear.
 *
 * The record (<stateDir>/triage.json) keeps what was seen, the verdict and
 * how it ended, so that "Arcadia handled it" can be counted and opened.
 * The portfolio's Triage setting controls the pass.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { BoardStep } from "./board.js";
import { isDeployStep } from "./deployStep.js";
import { notYours } from "./notYours.js";
import { isReleaseAsk } from "./plain.js";
import { isSettled } from "./model.js";
import { withFileLock, writeJsonAtomic, type LoopStore } from "./store.js";
import type { DecisionCard, LoopProject, LoopTask } from "./types.js";
import { waitsOnWords } from "./workPriority.js";
import { cardItemId, readWorkSnapshot, workSnapshotReads, type projectWorkSnapshot, type WorkItem } from "./workSnapshot.js";

export const TRIAGE_FILE = "triage.json";
/** Ended entries kept in the record; the oldest go first. Open entries are never dropped. */
export const TRIAGE_KEEP = 500;
/** Without a known return time, harm landing within this many hours is told at once. */
export const SOON_HOURS = 12;

export const triageOn = (store: LoopStore): boolean => store.readConfig().triage !== false;

type Snapshot = ReturnType<typeof projectWorkSnapshot>;

export type TriageLevel = 1 | 2 | 3 | 4;
export type TriageActor = "arcadia" | "operator" | "outside";
/** When harm lands if nobody acts. "none" means the records hold no date, not that there is no deadline. */
export type TriageUrgency = { kind: "now"; since: string } | { kind: "date"; at: string } | { kind: "none" };
export type TriageVerdict = "handle" | "watch" | "tell-now" | "tell-brief" | "let-go" | "unread";

export interface TriageItem {
  /** Stable across passes: the work snapshot's item id. */
  key: string;
  /** Usually one. A shared cause names several; a host-wide one names none. */
  projects: string[];
  title: string;
  actor: TriageActor;
  urgency: TriageUrgency;
  /** Null: the records don't establish what this holds up. */
  level: TriageLevel | null;
  verdict: TriageVerdict;
  /** One plain sentence: why this verdict. */
  why: string;
  /** The snapshot's next move for it. A shared cause uses the member with the highest-priority verdict. */
  move: WorkItem["move"];
  /** What the screens act on: the request, card, tasks and steps behind this item. */
  source: { itemIds: string[]; requestIds: string[]; cardIds: string[]; taskIds: string[]; stepCodes: string[] };
  /** The card's recommended option, when it has one. */
  recommended: string | null;
  effortMinutes: number | null;
  /** The snapshot's estimate and where it comes from; null when nothing gives one (then nothing is said about effort). */
  effort: WorkItem["effort"];
  /** What waits on it, by name (the snapshot's waitsOn; a shared cause's members together). Empty: no record names anything, so nothing is said. */
  waitsOn: string[] | null;
  /** A pull request to review: what it changes. */
  changes: string | null;
}

export interface Triage {
  observedAt: string;
  /** Something behind this list couldn't be read or trusted. Never show calm over it. */
  unread: boolean;
  /** Projects whose records were all read. Only their items can be said to have ended. */
  readable: string[];
  /** The whole portfolio was read and trusted, so a project that isn't in it is really gone. */
  whole: boolean;
  /** Everything open, most pressing first. */
  items: TriageItem[];
  /** Keys of the items that are the operator's, in the order to show them. */
  forOperator: string[];
  counts: Record<TriageVerdict, number>;
  revision: string;
}

/** The records behind the snapshot, read by the caller. A project that couldn't be read is simply absent. */
export interface TriageFacts {
  projects: ReadonlyMap<string, LoopProject>;
  cards: readonly DecisionCard[];
  board: readonly BoardStep[];
  /** When the operator is next expected, if known. */
  expectedBackAt?: string | null;
  /** False where the operator can't start agents' steps by hand (the app's launch switch is off): such a step is then not theirs to act on. */
  launch?: boolean;
}

const OPERATOR_MOVES: ReadonlySet<WorkItem["move"]> = new Set(["answer", "check-setup", "review-outage", "do-step", "check-launch", "review-task"]);
const VERDICT_ORDER: Record<TriageVerdict, number> = { "unread": 0, "tell-now": 1, "tell-brief": 2, "let-go": 3, "watch": 4, "handle": 5 };
const stable = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const releaseTask = (task: LoopTask | undefined) => task?.boardCode?.toUpperCase().startsWith("DEPLOY-") === true;
/** Words in a worker's question that put it on the way to customers: a release, a deploy, going live, publishing, production. */
const RELEASE_WORDS = /\b(releases?|released|releasing|deploy(s|ed|ing|ment|ments)?|go(es|ing)? live|publish(es|ed|ing)?|app store|(to|in|into|on) production|production (deploy|release|push))\b/i;

/**
 * A worker's question about a release or a production deploy (Issue 3876). Such a question has no
 * plain words and its task is an ordinary one, so its own words are the evidence. Release notes are no release.
 */
export function isReleaseQuestion(card: Pick<DecisionCard, "kind" | "questionKey" | "title" | "taskId"> | undefined): boolean {
  // Only a question someone asked: a worker's (it has a task) or the coordinator's. Arcadia's own cards name plans in their titles.
  const asked = card?.kind === "needs-you" && (card.taskId !== null || card.questionKey.startsWith("coordinator:"));
  if (!card || !asked || card.questionKey.startsWith("permit:") || card.questionKey.startsWith("momentum:")) return false;
  return RELEASE_WORDS.test(card.title.replace(/\brelease notes?\b/gi, ""));
}

function urgencyOf(item: WorkItem, now: number): TriageUrgency {
  if (!item.consequenceAt) return { kind: "none" };
  const date = Date.parse(item.consequenceAt);
  if (!Number.isFinite(date)) return { kind: "none" };
  return date <= now ? { kind: "now", since: item.consequenceAt } : { kind: "date", at: item.consequenceAt };
}

/** Rank of an urgency: already happening, then the nearest date, then no date on record. */
function urgencyRank(urgency: TriageUrgency): number {
  return urgency.kind === "now" ? -Infinity : urgency.kind === "date" ? Date.parse(urgency.at) : Infinity;
}

/**
 * What it holds up, in words, or null. At level 4 no record names anything waiting, and that is not proof
 * that nothing does (Issues 3876 to 3880), so the line is left out rather than say nothing waits.
 */
function levelWords(level: TriageLevel | null, waitsOn: readonly string[]): string | null {
  const named = waitsOn.length ? waitsOnWords(waitsOn) : null;
  return level === 2 ? `It stops a release reaching customers${named ? ` (${named})` : ""}` :
    level === 3 ? named ?? "It stops other work" :
    level === null ? "Its plan's records disagree, so what it holds up isn't counted" : null;
}

/** The operator's verdict and its reason, from the level and when harm lands. */
function tell(level: TriageLevel | null, waitsOn: readonly string[], urgency: TriageUrgency, horizon: number): Pick<TriageItem, "verdict" | "why"> {
  const words = levelWords(level, waitsOn);
  const lands = urgency.kind === "now" || (urgency.kind === "date" && Date.parse(urgency.at) <= horizon);
  return {
    verdict: lands ? "tell-now" : "tell-brief",
    why: words === null
      ? urgency.kind === "now" ? "Its date has passed." :
        lands ? "Its date comes before you are next expected." :
        urgency.kind === "date" ? `It can wait until ${urgency.at.slice(0, 10)}.` : "No date is on record, so it waits for your next visit."
      : urgency.kind === "now" ? `${words}, and its date has passed.` :
        lands ? `${words}, and its date comes before you are next expected.` :
        urgency.kind === "date" ? `${words}. It can wait until ${urgency.at.slice(0, 10)}.` : `${words}. No date is on record, so it waits for your next visit.`
  };
}

/**
 * The pass. Settled items (nothing left to do) are left out: the record
 * notes how they ended. `items` come from one snapshot, so a caller that
 * holds a snapshot never reads twice.
 */
export function triage(snapshot: Pick<Snapshot, "observedAt" | "uncertain" | "projects">, facts: TriageFacts): Triage {
  const now = Date.parse(snapshot.observedAt);
  const horizon = facts.expectedBackAt && Number.isFinite(Date.parse(facts.expectedBackAt))
    ? Math.max(Date.parse(facts.expectedBackAt), now) : now + SOON_HOURS * 3_600_000;
  const cards = new Map(facts.cards.map((card) => [card.id, card]));
  const steps = new Map(facts.board.map((step) => [`${step.project}:${step.code}`, step]));
  const judged: TriageItem[] = [];

  for (const project of snapshot.projects) {
    const record = facts.projects.get(project.slug);
    const tasks = new Map(record?.tasks.map((task) => [task.id, task]));
    const merging = new Set(project.waits.map((wait) => wait.taskId));
    for (const item of project.items) {
      if (item.move === "none") continue;
      const card = item.cardId ? cards.get(item.cardId) : undefined;
      const linked = item.tasks.map((task) => tasks.get(task.id)).filter((task): task is LoopTask => !!task);
      const board = item.steps.map((step) => steps.get(`${project.slug}:${step.code}`)).filter((step): step is BoardStep => !!step);
      const held = (item.heldTaskIds ?? []).map((id) => tasks.get(id));
      const last = linked.at(-1)?.attempts.at(-1);
      const urgency = urgencyOf(item, now);

      // How important, on evidence only.
      const release = isReleaseAsk(card?.plain) || isReleaseQuestion(card) || board.some(isDeployStep) || linked.some(releaseTask) || held.some(releaseTask);
      // Its own stopped task is work it stops, though nothing else waits behind it (Issue 3880).
      const blocks = (item.heldTaskIds?.length ?? 0) > 0 || (item.stoppedTaskIds?.length ?? 0) > 0 || (card?.fixIt?.blocks.length ?? 0) > 0;
      // The snapshot's null means the impact was not established: that stays unknown, whoever's the item is.
      // A confirmed outage is happening now, whatever its recorded start time says (missing, unreadable or ahead of the clock).
      const outage = item.move === "review-outage";
      const level: TriageLevel | null = outage ? 1 : release ? 2 : blocks ? 3 : item.heldTaskIds === null ? null : 4;

      // Who can act, and so the verdict.
      const mine = notYours(last);
      const usage = last?.usageLimited === true && linked.at(-1)?.status !== "running";
      let actor: TriageActor;
      let verdict: TriageVerdict;
      let why: string;
      if (item.freshness !== "fresh" && (item.withheld || item.move === "refresh")) {
        actor = item.owner === "operator" ? "operator" : "arcadia";
        verdict = "unread";
        why = "Its records couldn't be read or disagree, so Arcadia can't say whether it needs you.";
      } else if (outage) {
        actor = "operator";
        verdict = "tell-now";
        why = `${item.title}. ${item.outage}`;
      } else if (item.move === "review-task" && mine) {
        actor = "arcadia";
        verdict = "handle";
        why = mine === "recovering" ? "It failed and Arcadia is trying it again by itself." : "It failed for a reason that is Arcadia's to deal with, not yours.";
      } else if ((item.move === "check-launch" || !OPERATOR_MOVES.has(item.move)) && linked.length > 0 && linked.every((task) => task.onHold)) {
        actor = "operator";
        verdict = "watch";
        why = "You chose to leave it for now. It waits until you start it.";
      } else if (item.move === "check-launch" && (facts.launch === false || !item.recommendable)) {
        // An agent's step nobody can start by hand right now: starts are off, paused, at their limit, or its turn hasn't come.
        actor = "arcadia";
        verdict = "watch";
        why = "It is an agent's step that can't be started right now. Arcadia keeps it until it can.";
      } else if (OPERATOR_MOVES.has(item.move)) {
        actor = "operator";
        // A permission ask names the running task it stops (the snapshot's stoppedTaskIds), so it ranks as stopping work.
        ({ verdict, why } = tell(level, item.waitsOn ?? [], urgency, horizon));
      } else if (item.owner === "operator") {
        actor = "operator";
        verdict = "watch";
        why = "It is your step, and its turn hasn't come yet. Arcadia shows it when it has.";
      } else if (linked.some((task) => merging.has(task.id))) {
        actor = "outside";
        verdict = "watch";
        why = "The work is done and waits for its pull request to merge. Arcadia checks again by itself.";
      } else if (usage) {
        actor = "outside";
        verdict = "watch";
        why = "The coding agent ran out of usage. Arcadia starts it again when usage returns.";
      } else if (board.some((step) => step.parked)) {
        actor = "arcadia";
        verdict = "watch";
        why = "It is on the back burner and comes back by itself.";
      } else {
        actor = "arcadia";
        verdict = "handle";
        why = linked.some((task) => task.status === "running") ? "An agent is working on it." : "It is Arcadia's to do, in its turn.";
      }
      const entry: TriageItem = {
        // One broken setup keeps one key however many cards it is behind, so the record follows the cause, not a card.
        key: card?.fixIt && verdict !== "unread" ? `fix:${card.fixIt.check}:${card.fixIt.cause}` : item.id,
        projects: [project.slug], title: item.title, actor, urgency, level, verdict, why, move: item.move,
        source: {
          itemIds: [item.id], requestIds: item.request ? [item.request.id] : [], cardIds: item.cardId ? [item.cardId] : [],
          taskIds: item.tasks.map((task) => task.id), stepCodes: item.steps.map((step) => step.code)
        },
        recommended: card?.recommended ?? null, effortMinutes: item.effortMinutes,
        effort: item.effort ?? null, waitsOn: item.waitsOn ?? null, changes: item.changes ?? null
      };
      judged.push(entry);
    }
  }

  // One broken setup behind several cards is one thing to tell, naming every project it touches.
  const merged = new Map<string, TriageItem>();
  for (const entry of judged) {
    const first = merged.get(entry.key);
    if (!first) {
      merged.set(entry.key, entry);
      continue;
    }
    first.projects = [...new Set([...first.projects, ...entry.projects])].sort();
    const takesLead = VERDICT_ORDER[entry.verdict] < VERDICT_ORDER[first.verdict];
    for (const field of ["itemIds", "requestIds", "cardIds", "taskIds", "stepCodes"] as const) {
      if (takesLead) first.source[field].unshift(...entry.source[field]);
      else first.source[field].push(...entry.source[field]);
    }
    // The most important established level wins; with none at 3 or above, one unknown member keeps the cause unknown.
    const known = [first.level, entry.level].filter((value): value is TriageLevel => value !== null);
    const top = known.length ? Math.min(...known) as TriageLevel : null;
    first.level = top !== null && top <= 3 ? top : known.length === 2 ? top : null;
    if (urgencyRank(entry.urgency) < urgencyRank(first.urgency)) first.urgency = entry.urgency;
    // Everything any member holds up waits on the shared cause; one member the records can't count keeps it uncounted.
    first.waitsOn = first.waitsOn && entry.waitsOn ? [...new Set([...first.waitsOn, ...entry.waitsOn])].sort() : null;
    if (takesLead) {
      const { verdict, why, actor, move, title, recommended, effortMinutes, effort, changes } = entry;
      Object.assign(first, { verdict, why, actor, move, title, recommended, effortMinutes, effort, changes });
    }
    // Recompute even if the reason came from a member with a different level.
    if (first.verdict === "tell-now" || first.verdict === "tell-brief") {
      Object.assign(first, tell(first.level, first.waitsOn ?? [], first.urgency, horizon));
    }
  }
  const items = [...merged.values()];

  // Unknown importance sorts after 3 and before 4: it may matter, and nothing shows that it does.
  const levelRank = (level: TriageLevel | null) => level ?? 3.5;
  items.sort((a, b) => Number(b.level === 1) - Number(a.level === 1) || VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict] || levelRank(a.level) - levelRank(b.level) ||
    (urgencyRank(a.urgency) === urgencyRank(b.urgency) ? 0 : urgencyRank(a.urgency) < urgencyRank(b.urgency) ? -1 : 1) || stable(a.key, b.key));
  const counts: Record<TriageVerdict, number> = { "handle": 0, "watch": 0, "tell-now": 0, "tell-brief": 0, "let-go": 0, "unread": 0 };
  for (const entry of items) counts[entry.verdict] += 1;
  return {
    observedAt: snapshot.observedAt,
    unread: snapshot.uncertain || counts.unread > 0,
    readable: snapshot.projects.filter((project) => !project.uncertain).map((project) => project.slug).sort(),
    whole: !snapshot.uncertain,
    items,
    forOperator: items.filter((entry) => entry.verdict === "tell-now" || entry.verdict === "tell-brief").map((entry) => entry.key),
    counts,
    revision: createHash("sha256").update(JSON.stringify(items)).digest("hex")
  };
}

/** The importance of each snapshot item, by its id, for the shared order (workPriority.ts). Shared causes give every member their level. */
export function triageLevels(result: Triage): Map<string, TriageLevel | null> {
  return new Map(result.items.flatMap((entry) => entry.source.itemIds.map((id) => [id, entry.level] as const)));
}

// ---- the record ----

export type TriageEnding = "arcadia" | "operator" | "gone";

export interface TriageEntry {
  key: string;
  projects: string[];
  title: string;
  firstSeenAt: string;
  verdict: TriageVerdict;
  level: TriageLevel | null;
  why: string;
  /** When the verdict or level last changed. */
  changedAt: string;
  /** When it last came back after it had ended. */
  reopenedAt?: string;
  /** Earlier verdicts, oldest first, at most ten. */
  earlier: { verdict: TriageVerdict; until: string }[];
  /** Whether it was ever the operator's to act on. */
  reachedOperator: boolean;
  /** Tasks this entry stood in for while it was the operator's (a question's tasks), by their keys: they reached the operator too. */
  marks?: string[];
  endedAt: string | null;
  /** How it ended: Arcadia finished it, the operator did, or it left the records. */
  ending: TriageEnding | null;
}

export interface TriageRecord {
  schema: 1;
  updatedAt: string;
  entries: TriageEntry[];
}

export const triagePath = (stateDir: string): string => path.join(stateDir, TRIAGE_FILE);

export function readTriageRecord(stateDir: string): TriageRecord {
  const file = triagePath(stateDir);
  if (!existsSync(file)) return { schema: 1, updatedAt: "", entries: [] };
  const value = JSON.parse(readFileSync(file, "utf8")) as TriageRecord;
  if (value?.schema !== 1 || !Array.isArray(value.entries)) throw new Error("The triage record isn't in a form Arcadia can read.");
  return value;
}

const told = (verdict: TriageVerdict) => verdict === "tell-now" || verdict === "tell-brief" || verdict === "let-go";

/** Since when this item has been the operator's to act on without a break: never counted from before its turn came, or from while it was parked. Null while it isn't theirs. */
export function operatorSince(entry: Pick<TriageEntry, "verdict" | "earlier" | "firstSeenAt" | "endedAt" | "reopenedAt">): string | null {
  if (entry.endedAt || !told(entry.verdict)) return null;
  // A read that failed in between says nothing about whose turn it was.
  const turn = entry.earlier.filter(({ verdict }) => !told(verdict) && verdict !== "unread").at(-1)?.until ?? entry.firstSeenAt;
  return entry.reopenedAt && Date.parse(entry.reopenedAt) > Date.parse(turn) ? entry.reopenedAt : turn;
}

/** Older records appended a second entry when a key returned. Keep its latest state and earlier operator involvement. */
function entriesByKey(entries: readonly TriageEntry[]): Map<string, TriageEntry> {
  const byKey = new Map<string, TriageEntry>();
  for (const entry of entries) {
    const prior = byKey.get(entry.key);
    const marks = [...new Set([...(prior?.marks ?? []), ...(entry.marks ?? [])])];
    byKey.set(entry.key, {
      ...entry, firstSeenAt: prior?.firstSeenAt ?? entry.firstSeenAt,
      reachedOperator: entry.reachedOperator || prior?.reachedOperator === true,
      ...(marks.length ? { marks } : {})
    });
  }
  return byKey;
}

/**
 * Folds one pass into the record. An entry ends when its item is no longer
 * open. `endedBy` says who ended each key that left the list; a key it
 * doesn't know is "gone". An entry ends only when every project it names
 * was read in full: an item missing from a partial read may still be open.
 *
 * A task that asks a question leaves the list while its question stands in
 * for it, and comes back after the answer. So a told item marks its tasks'
 * entries as having reached the operator, and a key that returns keeps that
 * mark: work the operator answered for is never counted as handled alone.
 */
export function foldTriage(record: TriageRecord, result: Triage, endedBy: (key: string) => TriageEnding | null): TriageRecord {
  const at = result.observedAt;
  const open = new Map(result.items.map((entry) => [entry.key, entry]));
  const byKey = entriesByKey(record.entries);
  const entries = [...byKey.values()];
  const live = new Map(entries.filter((entry) => !entry.endedAt).map((entry) => [entry.key, entry]));
  // An operator's item nobody could read may have been theirs to act on all along: it reaches them too, so the count errs low.
  const reaches = (item: TriageItem) => told(item.verdict) || (item.verdict === "unread" && item.actor === "operator");
  const stoodFor = (item: TriageItem) => reaches(item) ? item.projects.flatMap((project) => item.source.taskIds.map((id) => `task:${project}:${id}`)) : [];
  // The marks are kept on the told entry, so a task first seen after its question was answered is still known to have reached the operator.
  const reached = new Set([
    ...entries.filter((entry) => entry.reachedOperator).flatMap((entry) => [entry.key, ...(entry.marks ?? [])]),
    ...result.items.flatMap(stoodFor)
  ]);
  for (const entry of entries) entry.reachedOperator ||= reached.has(entry.key);
  for (const item of result.items) {
    const entry = byKey.get(item.key);
    if (!entry) {
      entries.push({
        key: item.key, projects: item.projects, title: item.title, firstSeenAt: at, verdict: item.verdict, level: item.level, why: item.why,
        changedAt: at, earlier: [], reachedOperator: reaches(item) || reached.has(item.key), endedAt: null, ending: null,
        ...(stoodFor(item).length ? { marks: stoodFor(item) } : {})
      });
      continue;
    }
    if (entry.endedAt) {
      entry.endedAt = null;
      entry.ending = null;
      entry.changedAt = at;
      entry.reopenedAt = at;
    }
    if (entry.verdict !== item.verdict) entry.earlier = [...entry.earlier, { verdict: entry.verdict, until: at }].slice(-10);
    if (entry.verdict !== item.verdict || entry.level !== item.level) entry.changedAt = at;
    Object.assign(entry, { projects: item.projects, title: item.title, verdict: item.verdict, level: item.level, why: item.why });
    entry.reachedOperator ||= reaches(item);
    const marks = [...new Set([...(entry.marks ?? []), ...stoodFor(item)])];
    if (marks.length) entry.marks = marks;
  }
  const readable = new Set(result.readable);
  for (const entry of live.values()) {
    // A project missing from a whole, trusted portfolio read was removed: its entries end too.
    if (open.has(entry.key) || !(result.whole || entry.projects.every((project) => readable.has(project)))) continue;
    entry.endedAt = at;
    entry.ending = endedBy(entry.key) ?? "gone";
  }
  const ended = entries.filter((entry) => entry.endedAt).sort((a, b) => stable(a.endedAt!, b.endedAt!));
  const dropped = new Set(ended.slice(0, Math.max(0, ended.length - TRIAGE_KEEP)));
  return { schema: 1, updatedAt: at, entries: entries.filter((entry) => !dropped.has(entry)) };
}

/** Writes one pass to the record under its own lock. A pass older than the record's last one is dropped: it would reopen what has ended. */
export function recordTriage(stateDir: string, result: Triage, endedBy: (key: string) => TriageEnding | null): TriageRecord {
  const file = triagePath(stateDir);
  return withFileLock(file, () => {
    const record = readTriageRecord(stateDir);
    if (record.updatedAt && Date.parse(result.observedAt) < Date.parse(record.updatedAt)) return record;
    const next = foldTriage(record, result, endedBy);
    writeJsonAtomic(file, next);
    return next;
  });
}

/**
 * What Arcadia dealt with since a time, without it ever being the operator's
 * to act on. An entry last seen unread is left out: a pass that couldn't
 * read a project lists its finished work too, and nothing shows Arcadia did
 * anything about it. The count errs low, never high.
 */
export function handledSince(record: TriageRecord, since: string): TriageEntry[] {
  const from = Date.parse(since);
  const latest = entriesByKey(record.entries);
  return [...latest.values()].filter((entry) => entry.endedAt && entry.ending === "arcadia" && !entry.reachedOperator && entry.verdict !== "unread" && Date.parse(entry.endedAt) >= from)
    .sort((a, b) => stable(b.endedAt!, a.endedAt!));
}

/** The list with what Arcadia dealt with by itself in the last day. `handled` is null when the record couldn't be read. */
export type TriageView = Triage & { handled: { since: string; count: number; entries: TriageEntry[] } | null };

/** How many handled entries one read carries; the count is always whole. */
export const HANDLED_SHOWN = 50;

// ---- reading the host ----

/** The records behind a snapshot. What can't be read is left out; the snapshot already says it couldn't be read. */
export function triageFacts(snapshot: ReturnType<typeof readWorkSnapshot>): TriageFacts {
  const projects = new Map<string, LoopProject>();
  const cards: DecisionCard[] = [];
  const board: BoardStep[] = [];
  for (const input of snapshot[workSnapshotReads].projects) {
    if (input.project.state === "fresh" && input.project.value) projects.set(input.slug, input.project.value);
    if (input.cards.state === "fresh" && input.cards.value) cards.push(...input.cards.value);
    if (input.board.state === "fresh" && input.board.value) board.push(...input.board.value);
  }
  return { projects, cards, board };
}

/** Who ended an item that left the list, from the records: the operator's answer or own step, or Arcadia's finished work. */
export function triageEnding(facts: TriageFacts): (key: string) => TriageEnding | null {
  return (key) => {
    const [kind, slug, ...rest] = key.split(":");
    const id = rest.join(":");
    if (kind === "fix") {
      // slug is the check and the rest is the cause: Arcadia closes the card when the check passes, or the operator says it is fixed.
      const answers = facts.cards.filter((card) => card.fixIt?.check === slug && card.fixIt.cause === id && card.answer).map((card) => card.answer!.by);
      return answers.includes("operator") ? "operator" : answers.length ? "arcadia" : null;
    }
    if (kind === "question" || kind === "card") {
      const answers = facts.cards.filter((card) => cardItemId(card) === key && card.answer).map((card) => card.answer!.by);
      return answers.includes("operator") ? "operator" : answers.length ? "arcadia" : null;
    }
    if (kind === "task") {
      const task = facts.projects.get(slug)?.tasks.find((entry) => entry.id === id);
      if (!task || !isSettled(task)) return null;
      return task.owner === "operator" ? "operator" : "arcadia";
    }
    if (kind === "step") {
      const step = facts.board.find((entry) => entry.project === slug && entry.code === id);
      if (!step?.doneAt) return null;
      return step.doneBy === "merged" || step.doneBy === "deployed" ? "arcadia" : step.doneBy ? "operator" : null;
    }
    return null;
  };
}

/** One pass over the host as it is now, written to the record. The loop's tick calls it; reading the list never writes. */
export function recordTriagePass(store: LoopStore, env: NodeJS.ProcessEnv, now: Date): Triage {
  const snapshot = readWorkSnapshot(store, env, now);
  const facts = triageFacts(snapshot);
  const result = triage(snapshot, facts);
  recordTriage(store.stateDir, result, triageEnding(facts));
  return result;
}
