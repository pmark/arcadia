import { useEffect, useMemo, useRef, useState } from "react";
import { useRead, useSource, useWrite, type Read } from "../client/data.tsx";
import { draftClient } from "../client/drafts.ts";
import type { FocusSubject, FocusTarget } from "../../../../src/loop/focusFirewall.ts";
import { keepRecord, keptRecord } from "../client/workingRecord.ts";
import type { DraftItem } from "../contract/drafts.ts";
import type { Board, BoardStep, DecisionCard, LoopProject, Persona } from "../contract/operator.ts";
import { servesOutcome, whenWords } from "./protectedFocus.ts";
import {
  ageWords, changesSince, isReturn, laterLook, lookOf, PART_TITLE, RECORD_PARTS, seenKeys, workingRecord,
  type Change, type KeptRecord, type Look, type RecordInput, type RecordLine, type WorkingRecord as Record_
} from "./workingRecord.ts";
import type { LastLook } from "../../../../src/loop/lastLook.ts";

/** How often the record is kept again while it is on screen, so its time says when the operator was last here. */
const KEEP_EVERY_MS = 60_000;
const CONVERSATION_LIMIT = 200;
/** How long an opening waits for the host's look before going on with this device's alone. */
const LOOK_WAIT_MS = 5_000;

export interface Working {
  /** The record drawn now: derived from the records, or the kept one when they can't be read yet. */
  record: Record_ | null;
  /** The record is this device's snapshot, from this time, because the records couldn't be read. */
  keptOnly: string | null;
  /** This opening is a return after a while away: it opens on the next action and what changed. */
  returning: boolean;
  /** When the operator was last on the step, on a return: the later of the host's look and this device's. */
  lastHere: string | null;
  /** Where the look compared against came from: the host (any device) or only this device. */
  baseline: "host" | "device" | null;
  changes: Change[];
  unknown: string[];
  /** The first reads have landed (or failed). */
  settled: boolean;
  /** The operator has the picture again: the return part folds away. */
  back: () => void;
  /** What an idea kept now is kept beside (a task id, pull request URL or board step a draft may name), or null when nothing can be. */
  beside: string | null;
  /** Read the kept ideas again, after one was kept here. */
  readIdeas: () => void;
}

type Seen = { look: Look; from: "host" | "device" };

/** The later of the host's look and this device's snapshot. */
function baselineOf(host: LastLook | null, device: KeptRecord | null): Seen | null {
  const local = device ? lookOf(device) : null;
  const later = laterLook<Look>(host, local);
  return later ? { look: later, from: later === host ? "host" : "device" } : null;
}

/**
 * The working record of the open step (F07), derived from the host's
 * records. What the operator last saw is kept on the host (src/loop/lastLook.ts),
 * so a phone opened after the laptop compares with the later look; the
 * record itself is also kept on this device (client/workingRecord.ts) for
 * when the host can't be reached.
 */
export function useWorkingRecord(focus: FocusSubject, reads: {
  board: Read<Board>;
  project: Read<LoopProject>;
  cards: Read<DecisionCard[]>;
  people: Read<Persona[]>;
}, { returnedAt, ordinary = false, ideasKept = 0 }: { returnedAt?: string; ordinary?: boolean; ideasKept?: number } = {}): Working {
  const { board, project, cards, people } = reads;
  const source = useSource();
  const conversation = useRead(`conversation:${focus.project}:record`, (s) => s.conversation(focus.project, { limit: CONVERSATION_LIMIT }));
  const [drafts, setDrafts] = useState<DraftItem[] | null | undefined>(undefined);
  const [ideasRead, setIdeasRead] = useState(0);
  const { kind, id, project: slug } = focus;
  // This device's snapshot from the last time the view was on screen, read once before this opening keeps a new one.
  const [device, setDevice] = useState<KeptRecord | null>(() => keptRecord(focus, ordinary));
  // The host's look, read before this opening decides whether it is a return; undefined while reading.
  const [host, setHost] = useState<LastLook | null | undefined>(() => (source.lastLook ? undefined : null));
  // The host's look when it came after LOOK_WAIT_MS, once this opening had gone on without it.
  const [late, setLate] = useState<LastLook | null>(null);
  const [returning, setReturning] = useState(() => !!returnedAt);
  const [left, setLeft] = useState<Seen | null>(null);
  // Set in the same update as returning, so nothing is kept before the return is decided.
  const [ready, setReady] = useState(false);
  // While a return is being checked, nothing is kept: a keep would restamp the look being compared.
  const checking = useRef(false);
  // The operator pressed Back on it: a late answer must not bring the return back.
  const resumed = useRef(false);

  useEffect(() => {
    if (!source.lastLook) return;
    let live = true;
    let waiting = true;
    source.lastLook({ kind, id, project: slug }).then(
      (look) => { if (live) (waiting ? setHost : setLate)(look ?? null); },
      () => { if (live) setHost((now) => now ?? null); }
    );
    // A host that doesn't answer mustn't hold up this device's snapshot.
    const timer = setTimeout(() => {
      waiting = false;
      if (live) setHost((now) => (now === undefined ? null : now));
    }, LOOK_WAIT_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [source, kind, id, slug]);

  useEffect(() => {
    if (ready || host === undefined) return;
    const seen = baselineOf(host, device);
    setLeft(seen);
    if (!returnedAt && isReturn(seen?.look ?? null, Date.now())) setReturning(true);
    setReady(true);
  }, [ready, host, device, returnedAt]);

  // A slow host's answer still counts when it is the later look.
  useEffect(() => {
    if (!ready || !late) return;
    setLate(null);
    if (resumed.current || (left && laterLook<Look>(late, left.look) !== late)) return;
    setLeft({ look: late, from: "host" });
    if (!returnedAt && isReturn(late, Date.now())) setReturning(true);
  }, [ready, late, left, returnedAt]);

  useEffect(() => {
    let live = true;
    draftClient.read(focus.project).then(
      (view) => { if (live) setDrafts(view ? view.design.items : null); },
      () => { if (live) setDrafts(null); }
    );
    return () => { live = false; };
    // Again after one is kept here, and on a return: another device may have kept one meanwhile.
  }, [focus.project, ideasRead, ideasKept, returning]);

  const has = <T,>(r: Read<T>): T | null => (r.data !== undefined && r.data !== null ? r.data : null);
  const firstRead = (r: Read<unknown>) => r.state === "reading" && r.data === undefined;
  const settled = ready && !firstRead(board) && !firstRead(project) && !firstRead(cards) && !firstRead(conversation) && drafts !== undefined;

  const input = useMemo<(RecordInput & { board: Board | null }) | null>(() => {
    if (!settled) return null;
    const boardData = has(board);
    const projectData = has(project);
    const step = focus.kind === "step" ? boardData?.steps.find((entry) => entry.code === focus.id) ?? null : null;
    const tasks = projectData?.tasks ?? null;
    const taskId = focus.kind === "task" ? focus.id : step?.planTask ?? step?.taskId ?? step?.task?.id ?? null;
    const task = focus.kind === "creative" ? null : tasks?.find((entry) => (taskId ? entry.id === taskId : entry.boardCode === focus.id)) ?? null;
    const serves = servesOutcome(focus, step, projectData);
    return {
      focus, step, task, tasks,
      serves: serves.kind === "plan" ? { plan: serves.plan, outcome: serves.outcome } : null,
      messages: has(conversation),
      drafts: drafts ?? null,
      cards: cards.state === "error" ? null : has(cards),
      people: has(people) ?? [],
      board: boardData
    };
  }, [settled, board.data, project.data, cards.data, cards.state, conversation.data, drafts, people.data, focus]);

  const nothingRead = !!input && !input.board && !input.tasks && !input.messages;
  const record = useMemo(() => (input && !nothingRead ? workingRecord(input) : null), [input, nothingRead]);
  const seen = useMemo(() => (input ? seenKeys(input) : []), [input]);

  // Keep the look on the host and the snapshot on this device as it goes, so a
  // return is timed from departure on any device. Not while Pick up here is
  // shown: keeping would restamp the time and the seen keys, so a reload or
  // close before Back on it would hide the gap and lose the return. The look
  // is kept the moment the operator is back on it.
  const latest = useRef<{ record: Record_; seen: string[] } | null>(null);
  latest.current = record ? { record, seen } : null;
  const keepBoth = useRef<(kept: KeptRecord, toHost?: boolean) => void>(() => undefined);
  keepBoth.current = (kept: KeptRecord, toHost = true) => {
    keepRecord(kept, ordinary);
    if (toHost && source.keepLook) void source.keepLook(lookOf(kept)).catch(() => undefined);
  };
  useEffect(() => {
    if (returning || !ready) return;
    const keep = () => {
      if (!latest.current || checking.current) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      keepBoth.current({ focus: { kind, id, project: slug }, at: new Date().toISOString(), ...latest.current });
    };
    keep();
    const timer = setInterval(keep, KEEP_EVERY_MS);
    return () => clearInterval(timer);
  }, [returning, ready, record, seen, kind, id, slug]);

  // Page hide also covers a close or a navigation when the browser reports it.
  useEffect(() => {
    if (returning || !ready) return;
    let away: KeptRecord | null = null;
    let live = true;
    const leave = () => {
      if (away || !latest.current) return;
      away = { focus: { kind, id, project: slug }, at: new Date().toISOString(), ...latest.current };
      keepBoth.current(away);
    };
    const back = async () => {
      const gone = away!;
      checking.current = true;
      // Another device may have looked meanwhile: compare with the later look.
      const hostLook = source.lastLook ? await source.lastLook({ kind, id, project: slug }).catch(() => null) : null;
      checking.current = false;
      if (!live) return;
      const since = baselineOf(hostLook, gone);
      if (isReturn(since?.look ?? null, Date.now())) {
        // A timer may have kept a newer snapshot while waking; the one from before leaving stands until Back on it.
        keepBoth.current(gone, false);
        setDevice(gone);
        setLeft(since);
        setReturning(true);
      } else {
        keepBoth.current({ ...gone, at: new Date().toISOString() });
        away = null;
      }
    };
    const change = () => {
      if (document.visibilityState === "hidden") leave();
      else if (away && !checking.current) void back();
    };
    document.addEventListener("visibilitychange", change);
    window.addEventListener("pagehide", leave);
    return () => {
      live = false;
      checking.current = false;
      document.removeEventListener("visibilitychange", change);
      window.removeEventListener("pagehide", leave);
    };
  }, [returning, ready, kind, id, slug, source]);

  const since = useMemo(() => {
    if (!returning || !left || !input) return { changes: [] as Change[], unknown: [] as string[] };
    return changesSince(left.look, record ?? device?.record ?? EMPTY, input);
  }, [returning, left, input, record, device]);

  return {
    record: record ?? (settled ? device?.record ?? null : null),
    keptOnly: !record && settled && device ? device.at : null,
    returning,
    lastHere: returning ? left?.look.at ?? returnedAt ?? null : null,
    baseline: left?.from ?? null,
    changes: since.changes,
    unknown: since.unknown,
    settled,
    back: () => { resumed.current = true; setReturning(false); },
    beside: input ? besideRef(input) : null,
    readIdeas: () => setIdeasRead((n) => n + 1)
  };
}

const EMPTY: Record_ = { intent: [], evidence: [], ruledOut: [], openQuestion: [], nextAction: null, withoutYou: [] };

/** Remember an explicitly opened step before the slower working-record reads finish. */
export function OpenStepRecord({ step, ideasKept }: { step: BoardStep; ideasKept: number }) {
  const { code, project, title } = step;
  const source = useSource();
  const { run, error } = useWrite();
  useEffect(() => {
    if (source.rememberStep) void run(() => source.rememberStep!(code, project));
  }, [run, source, code, project]);
  const focus = useMemo<FocusTarget>(() => ({ kind: "step", id: code, project, title }), [code, project, title]);
  const board = useRead("board", (s) => s.board());
  const projectRead = useRead(`project:${project}`, (s) => s.project(project));
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const people = useRead("personas", (s) => s.personas());
  const working = useWorkingRecord(focus, { board, project: projectRead, cards, people }, { ordinary: true, ideasKept });
  return <>
    {error && <p role="status">This host couldn't keep the step to resume. {error.message}</p>}
    <PickUp working={working} />
    <WorkingRecordView working={working} />
  </>;
}

/** A draft ref the host accepts (src/loop/drafts.ts checkRef): this Project's task id, else an https pull request URL, else the board step itself. */
function besideRef(input: RecordInput): string | null {
  if (input.task && /^task_[0-9a-f]{6,}$/.test(input.task.id)) return input.task.id;
  return [...(input.step?.prs ?? []), ...(input.task?.pendingMerges ?? [])].find((url) => /^https:\/\//.test(url))
    ?? (input.step ? `step:${input.step.code}` : null);
}

function Source({ line }: { line: RecordLine }) {
  return <span className="t-small">· {line.basis === "fact" ? "Recorded" : "Arcadia’s guess"}, from {line.source}</span>;
}

function Line({ line }: { line: RecordLine }) {
  return <>{line.text} <Source line={line} /></>;
}

const UNKNOWN = "Unknown: nothing in the step, its thread, worker reports or kept ideas records this.";

function NextAction({ working }: { working: Working }) {
  const { record } = working;
  if (!record) return <p>{working.settled ? "Unknown: the records couldn't be read and nothing was kept on this device." : "Reading the working record…"}</p>;
  if (record.nextAction) return <p><strong>{record.nextAction.text}</strong> <Source line={record.nextAction} /></p>;
  return <p>Unknown: the records don't hold an exact next action.{working.beside ? " Keep one with Keep an idea, starting “Next:”, and it shows here." : ""}</p>;
}

/** On a return: the exact next action first, then what changed since, the changes touching this step marked. */
export function PickUp({ working }: { working: Working }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const opened = useRef(false);
  useEffect(() => {
    if (!working.returning) opened.current = false;
    else if (!opened.current) {
      opened.current = true;
      heading.current?.focus();
    }
  }, [working.returning]);
  if (!working.returning) return null;
  const touching = working.changes.filter((change) => change.touches).length;
  return (
    <section className="stack" aria-labelledby="pick-up-title">
      <p className="t-label">You were last here {working.lastHere ? whenWords(working.lastHere) : "at a time not recorded"}</p>
      <h2 id="pick-up-title" ref={heading} tabIndex={-1} className="t-title">Pick up here</h2>
      <NextAction working={working} />
      {working.keptOnly && <p className="t-small">The records couldn't be read, so this is the record as kept on this device at {whenWords(working.keptOnly)}, {ageWords(working.keptOnly, Date.now())}.</p>}
      <h3 className="t-label">What changed since · {!working.baseline ? "nothing you saw before is recorded" : !working.settled ? "reading…" : working.changes.length === 0 ? "nothing recorded" : `${working.changes.length}, ${touching} touching this step`}</h3>
      {working.changes.length > 0 && <ul aria-label="What changed since">
        {working.changes.map((change, index) => <li key={index} data-touches={change.touches || undefined}>
          {change.touches && <strong>Touches this step · </strong>}{change.at ? `${whenWords(change.at)} · ` : ""}{change.text}
        </li>)}
      </ul>}
      {working.unknown.map((line) => <p key={line} className="t-small">{line}</p>)}
      <div className="row"><button type="button" className="btn" onClick={working.back}>Back on it</button></div>
    </section>
  );
}

/** The whole working record, folded: facts and guesses marked, unknown parts said to be unknown. */
export function WorkingRecordView({ working }: { working: Working }) {
  const { record } = working;
  return (
    <section className="stack" aria-label="Working record">
      {!working.returning && <><h2 className="t-label">{PART_TITLE.nextAction}</h2><NextAction working={working} /></>}
      {record && <details>
        <summary>Working record · kept as you go</summary>
        {working.keptOnly && <p className="t-small">As kept on this device at {whenWords(working.keptOnly)}, {ageWords(working.keptOnly, Date.now())}; the records couldn't be read.</p>}
        <dl>
          {RECORD_PARTS.map((part) => <div key={part}>
            <dt>{PART_TITLE[part]}</dt>
            <dd>{record[part].length === 0 ? UNKNOWN : <ul>{record[part].map((line, index) => <li key={index}><Line line={line} /></li>)}</ul>}</dd>
          </div>)}
        </dl>
      </details>}
    </section>
  );
}
