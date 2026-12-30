import { useState, type ReactNode } from "react";
import type { Board, BoardStep, Brand, ParkWake } from "../contract/operator.ts";
import { useWrite } from "../client/data.tsx";
import { go, href } from "../client/router.ts";
import { isStepDone } from "../design/status.ts";
import { generatedCode, withoutCode } from "../design/titles.ts";
import { Mark } from "./Mark.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { ageDays, cameBackRecently, groupMatesOf, PARK_WAKE_KINDS, projectQuiet, shelfOrder, STIR_DAYS, wakeWords, type ParkFacts } from "../../../../src/loop/backBurner.ts";

/**
 * The back burner (docs/design/back-burner/README.md): parked steps leave
 * the board and wait on one shelf row at its foot, each saying how it comes
 * back. Glyphs are ink, never status colour: a parked step is not a state
 * of the work.
 */

const KIND_WORDS: Record<ParkWake["kind"], string> = { date: "On a date", after: "After something else", room: "When there's room", someday: "Someday" };

/** The stove ring: the back burner's own mark. */
export function BurnerGlyph({ size = 16 }: { size?: number }) {
  return (
    <svg className="burner-glyph" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="8" cy="8" r="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="8" cy="8" r="1" fill="currentColor" />
    </svg>
  );
}

/** One glyph per way back. */
export function WakeGlyph({ kind, size = 14 }: { kind: ParkWake["kind"]; size?: number }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round" as const };
  return (
    <svg className="wake-glyph" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      {kind === "date" && (
        <g {...common}>
          <rect x="2" y="3.5" width="12" height="10.5" rx="1.5" />
          <path d="M2 7h12M5.5 1.8v3M10.5 1.8v3" />
        </g>
      )}
      {kind === "after" && (
        <g {...common}>
          <path d="M2 8h8.5M7.5 4.5 11 8l-3.5 3.5" />
          <path d="M13.5 3v10" />
        </g>
      )}
      {kind === "room" && (
        <g {...common}>
          <path d="M2 5.5v7h12v-7" />
          <path d="M5.5 9.5h5" strokeDasharray="1.6 1.6" />
        </g>
      )}
      {kind === "someday" && (
        <g {...common}>
          <path d="M4.5 12.5h7.2a2.8 2.8 0 0 0 .3-5.6A4 4 0 0 0 4.3 7.5a2.5 2.5 0 0 0 .2 5z" />
        </g>
      )}
    </svg>
  );
}

/** The return arrow beside a step that came back. */
function BackArrow() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
        <path d="M6 3.5 2.5 7 6 10.5" />
        <path d="M2.8 7H10a3.5 3.5 0 0 1 0 7H7.5" />
      </g>
    </svg>
  );
}

/** "Back" on a step that came back by itself in the last day; its why is the tooltip and the accessible name. */
export function BackMark({ step, now = new Date() }: { step: BoardStep; now?: Date }) {
  if (!cameBackRecently(step, now) || !step.cameBack) return null;
  return (
    <span className="back-mark" title={`Back from the back burner: ${step.cameBack.why}`}>
      <BackArrow />
      <span aria-hidden="true">Back</span>
      <span className="sr-only">Back from the back burner: {step.cameBack.why}</span>
    </span>
  );
}

/** The board without its parked steps: everything but the shelf and a step's own sheet reads this. */
export function withoutParked(board: Board): Board {
  return board.steps.some((s) => s.parked) ? { ...board, steps: board.steps.filter((s) => !s.parked) } : board;
}

/** How a step comes back, in words a listener hears: "comes back Thursday", "after NT-8 is done". */
export function wakeSentence(step: BoardStep, now = new Date()): string {
  const parked = step.parked;
  if (!parked) return "";
  switch (parked.wake.kind) {
    case "date":
      return `comes back ${new Date(parked.wake.on).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}`;
    case "after":
      return `comes back after ${parked.wake.step} is done`;
    case "room":
      return "comes back when its project is quiet";
    case "someday":
      return `someday, parked ${ageDays(parked, now)} days`;
  }
}

/** One shelf entry: a step, or a group parked together the same way at the same moment. */
interface ShelfEntry {
  key: string;
  steps: BoardStep[];
}

/** The shelf's sections, in tag order, each sorted by soonest return. Steps of one group parked together sit as one row. */
export function shelfSections(board: Board): { kind: ParkWake["kind"]; entries: ShelfEntry[] }[] {
  const parked = board.steps.filter((s) => s.parked).sort((a, b) => shelfOrder(a.parked!, b.parked!));
  const entries: ShelfEntry[] = [];
  const byKey = new Map<string, ShelfEntry>();
  for (const step of parked) {
    const key = `${step.project}|${step.group}|${step.parked!.at}|${JSON.stringify(step.parked!.wake)}`;
    const found = byKey.get(key);
    if (found) found.steps.push(step);
    else {
      const entry = { key, steps: [step] };
      byKey.set(key, entry);
      entries.push(entry);
    }
  }
  return PARK_WAKE_KINDS.map((kind) => ({ kind, entries: entries.filter((e) => e.steps[0].parked!.wake.kind === kind) })).filter((s) => s.entries.length > 0);
}

/** The folded row's soonest news: "2 this week" when dates fall within seven days. */
function soonWords(board: Board, now: Date): string | null {
  const soon = board.steps.filter((s) => s.parked?.wake.kind === "date" && Date.parse(s.parked.wake.on) - now.getTime() < 7 * 86_400_000).length;
  return soon > 0 ? `${soon} this week` : null;
}

/**
 * The shelf at the board's foot: one row when folded (glyph, name, soonest
 * news, count), four short sections when open. Never drawn when empty.
 */
export function Shelf({ board, brandOf, now = new Date(), ideas }: { board: Board; brandOf: (slug: string) => Brand | null; now?: Date; ideas?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const count = board.steps.filter((s) => s.parked).length;
  if (count === 0 && !ideas) return null;
  const soon = soonWords(board, now);
  const titleOf = (slug: string) => board.projects.find((p) => p.slug === slug)?.title ?? slug;
  return (
    <section className="panel shelf" aria-labelledby="shelf-head" data-open={open ? "" : undefined}>
      <h2 className="shelf-title" style={{ margin: 0 }}>
        <button type="button" id="shelf-head" className="shelf-toggle" aria-expanded={open} aria-controls="shelf-body" onClick={() => setOpen((v) => !v)}>
          <BurnerGlyph />
          <span className="grow">Back burner</span>
          {soon && !open && (
            <span className="t-small wake-words" aria-hidden="true">
              <WakeGlyph kind="date" />
              {soon}
            </span>
          )}
          {count > 0 && <><span className="count" data-tone="quiet" aria-hidden="true">
            {count}
          </span>
          <span className="sr-only">
            , {count} parked{soon ? `, ${soon}` : ""}
          </span></>}
          <span className="chevron" aria-hidden="true" />
        </button>
      </h2>
      {open && (
        <div id="shelf-body" className="shelf-body">
          {ideas}
          {shelfSections(board).map((section) => (
            <div key={section.kind} className="shelf-section">
              <h3 className="t-label shelf-kind">
                <WakeGlyph kind={section.kind} />
                {KIND_WORDS[section.kind]}
              </h3>
              <ul className="shelf-rows">
                {section.entries.map((entry) => (
                  <ShelfRow key={entry.key} entry={entry} brand={brandOf(entry.steps[0].project)} projectTitle={titleOf(entry.steps[0].project)} now={now} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function ShelfRow({ entry, brand, projectTitle, now }: { entry: ShelfEntry; brand: Brand | null; projectTitle: string; now: Date }) {
  const first = entry.steps[0];
  const parked = first.parked!;
  const group = entry.steps.length > 1;
  const aged = parked.wake.kind === "someday" && ageDays(parked, now) >= STIR_DAYS;
  const name = group ? `${first.group}, ${entry.steps.length} steps` : (generatedCode(first.code) ? withoutCode(first.title) : `${first.code}, ${first.title}`);
  return (
    <li data-aged={aged ? "" : undefined}>
      <a className="shelf-row" href={href({ name: "board", step: first.code })} aria-label={`${name}, ${projectTitle}, ${wakeWords(parked, now)}${aged ? ", stir" : ""}: ${wakeSentence(first, now)}${parked.why ? `. ${parked.why}` : ""}`}>
        <Mark brand={brand} size="sm" fallback={projectTitle} project={first.project} decorative />
        {!group && !generatedCode(first.code) && <span className="t-label step-code">{first.code}</span>}
        <span className="grow shelf-row-title">
          {group ? first.group : withoutCode(first.title)}
          {group && <span className="shelf-row-more"> · {entry.steps.length} steps</span>}
        </span>
        {aged && (
          <span className="stir-chip" aria-hidden="true">
            stir
          </span>
        )}
        <span className="t-small wake-words" aria-hidden="true">
          {wakeWords(parked, now)}
        </span>
      </a>
    </li>
  );
}

/** A local day as YYYY-MM-DD, for a date input (toISOString would give the UTC day). */
function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Midnight at the start of a local day, as an instant. */
function dayStart(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** The date chips: the next Monday and a month from today, both at the start of the day. */
export function dateChoices(now: Date): { label: string; on: Date }[] {
  const today = dayStart(now);
  const monday = new Date(today);
  monday.setDate(today.getDate() + (((8 - today.getDay()) % 7) || 7));
  // The same day next month, or its last day when that month is shorter (Jan 31 gives Feb 28).
  const last = new Date(today.getFullYear(), today.getMonth() + 2, 0).getDate();
  const month = new Date(today.getFullYear(), today.getMonth() + 1, Math.min(today.getDate(), last));
  return [
    { label: `${monday.toLocaleDateString("en-US", { weekday: "short" })} ${monday.getDate()}`, on: monday },
    { label: "In a month", on: month }
  ];
}

/** The board's live facts the park rules read: a step's own mark or task. */
export const STEP_FACTS: ParkFacts<BoardStep> = {
  done: (s) => !!s.doneAt || isStepDone(s),
  busy: (s) => s.task?.status === "running" || s.task?.status === "needs-you"
};

/** Steps a step may wait for: its project's open, unparked steps, other than itself and `parking`. */
export function afterChoices(step: BoardStep, board: Board, parking: BoardStep[] = []): BoardStep[] {
  return board.steps.filter((s) => s.project === step.project && s.code !== step.code && !parking.includes(s) && !s.parked && !STEP_FACTS.done(s));
}

/** Other open steps of the step's group that could be parked with it (not running, not waiting on the operator). */
export function groupMates(step: BoardStep, board: Board): BoardStep[] {
  return groupMatesOf(step, board.steps, STEP_FACTS);
}

/** Whether "when there's room" makes sense: false when the project is already quiet without these steps. */
export function roomWaits(step: BoardStep, board: Board, parking: BoardStep[]): boolean {
  return !projectQuiet(step.project, board.steps, STEP_FACTS, [step, ...parking]);
}

/** Why a step can't be parked right now, or null. */
export function cantPark(step: BoardStep): string | null {
  if (step.doneAt || isStepDone(step)) return "It's done.";
  if (step.task?.status === "running") return "It's running. Park it once its worker stops.";
  if (step.task?.status === "needs-you") return "It's waiting on your answer. Answer its card first.";
  return null;
}

/**
 * The back burner on a step's sheet: parked, it says how it comes back with
 * Bring back and Let go; otherwise a quiet Back burner button opens the one
 * question, "When should it come back?".
 */
export function ParkPanel({ step, board, now = new Date(), offer = true, onSaved }: { step: BoardStep; board: Board; now?: Date; /** False where the sheet has its own Later, so why it came back and putting it off are each in one place. */ offer?: boolean; onSaved?: (step: BoardStep) => void }) {
  const { run, busy, error } = useWrite();
  const [asking, setAsking] = useState(false);
  const back = cameBackRecently(step, now) && step.cameBack;

  if (step.parked) {
    const parked = step.parked;
    return (
      <section className="park-panel panel-sunken stack" aria-label="On the back burner">
        <p className="row-tight" style={{ margin: 0 }}>
          <BurnerGlyph />
          <span>
            On the back burner: {wakeSentence(step, now)}.{parked.why ? ` “${parked.why}”` : ""}
            {(step.parkedTimes ?? 0) >= 3 ? ` Parked ${step.parkedTimes} times.` : ""}
          </span>
        </p>
        <div className="row">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(async (s) => {
            const saved = await s.markStep(step.code, { park: null, expectedRevision: step.selectionRevision });
            onSaved?.(saved);
          })}>
            Bring back
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void run((s) => s.markStep(step.code, { letGo: {}, expectedRevision: step.selectionRevision })).then((done) => done && go({ name: "board", step: null }))}
          >
            Let go
          </button>
        </div>
        <p className="t-small" style={{ margin: 0 }}>
          Let go moves it to Done as “let go”. Nothing is deleted.
        </p>
        {error && <Problem error={error} />}
      </section>
    );
  }

  const refusal = cantPark(step);
  return (
    <>
      {offer && back && (
        <p className="t-small row-tight came-back" style={{ margin: 0 }}>
          <BackMark step={step} now={now} />
          <span>Came back: {step.cameBack!.why}</span>
        </p>
      )}
      {offer && !refusal && !asking && (
        <div className="row">
          <button type="button" className="btn btn-quiet" onClick={() => setAsking(true)}>
            <BurnerGlyph />
            Back burner
          </button>
        </div>
      )}
      {!refusal && asking && <ParkQuestion step={step} board={board} now={now} onDone={() => setAsking(false)} />}
    </>
  );
}

function Problem({ error }: { error: Error }) {
  return (
    <p className="t-small" role="alert" style={{ margin: 0 }}>
      <StatusGlyph status="failed" size="sm" /> {error.message}
    </p>
  );
}

/** The one question: "When should it come back?" Nothing parks until it is answered. */
export function ParkQuestion({ step, board, now, onDone }: { step: BoardStep; board: Board; now: Date; onDone: () => void }) {
  const { run, busy, error } = useWrite();
  const dates = dateChoices(now);
  const mates = groupMates(step, board);
  const projectTitle = board.projects.find((p) => p.slug === step.project)?.title ?? step.project;
  const [wake, setWake] = useState<ParkWake | null>(null);
  const [picked, setPicked] = useState("");
  const [why, setWhy] = useState("");
  const [whole, setWhole] = useState(false);
  const parking = whole ? mates : [];
  const afters = afterChoices(step, board, parking);
  const room = roomWaits(step, board, parking);
  // A choice the group box just ruled out is dropped, so the button never offers it.
  const shown: ParkWake | null =
    wake && ((wake.kind === "after" && !afters.some((s) => s.code === wake.step)) || (wake.kind === "room" && !room)) ? null : wake;

  const isDate = (on: Date) => shown?.kind === "date" && Date.parse(shown.on) === on.getTime();
  const confirm = (() => {
    if (!shown) return "Park it";
    switch (shown.kind) {
      case "date":
        return `Park until ${new Date(shown.on).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}`;
      case "after":
        return `Park until ${shown.step} is done`;
      case "room":
        return `Park until ${projectTitle} is quiet`;
      case "someday":
        return "Park for someday";
    }
  })();

  const submit = () => {
    if (!shown) return;
    const reason = why.trim() || undefined;
    // One request: the whole group parks, or none of it does.
    void run((s) => s.markStep(step.code, { park: { wake: shown, ...(reason ? { why: reason } : {}), ...(whole ? { group: true } : {}) }, expectedRevision: step.selectionRevision })).then((done) => {
      if (done) {
        onDone();
        go({ name: "board", step: null });
      }
    });
  };

  const choice = (label: ReactNode, value: ParkWake, checked: boolean, key: string, wide = false) => (
    <button key={key} type="button" role="radio" aria-checked={checked} className={`park-chip${wide ? " park-chip-wide" : ""}`} onClick={() => setWake(value)}>
      {label}
    </button>
  );

  return (
    <section className="park-question stack" aria-labelledby={`park-${step.code}`}>
      <h3 id={`park-${step.code}`} className="t-heading row-tight" style={{ margin: 0 }}>
        <BurnerGlyph size={20} />
        When should it come back?
      </h3>
      <div className="park-kinds stack" role="radiogroup" aria-labelledby={`park-${step.code}`}>
        <div className="park-kind">
          <span className="park-kind-head">
            <WakeGlyph kind="date" />
            On a date
          </span>
          <span className="park-chips">
            {dates.map((d) => choice(d.label, { kind: "date", on: d.on.toISOString() }, isDate(d.on), d.label))}
            <label className="park-chip park-pick" data-checked={shown?.kind === "date" && !dates.some((d) => isDate(d.on)) ? "" : undefined}>
              <span className="sr-only">Pick a date</span>
              <input
                type="date"
                min={localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))}
                value={picked}
                onChange={(e) => {
                  setPicked(e.target.value);
                  const [y, m, d] = e.target.value.split("-").map(Number);
                  if (y && m && d) setWake({ kind: "date", on: new Date(y, m - 1, d).toISOString() });
                }}
              />
            </label>
          </span>
        </div>
        {afters.length > 0 && (
          <div className="park-kind">
            <span className="park-kind-head">
              <WakeGlyph kind="after" />
              After another step is done
            </span>
            <span className="park-chips">
              {afters.slice(0, 3).map((s) => choice(generatedCode(s.code) ? withoutCode(s.title) : s.code, { kind: "after", step: s.code }, shown?.kind === "after" && shown.step === s.code, s.code))}
              {afters.length > 3 && (
                <label className="park-chip park-pick">
                  <span className="sr-only">Pick a step</span>
                  <select value={shown?.kind === "after" && !afters.slice(0, 3).some((s) => s.code === shown.step) ? shown.step : ""} onChange={(e) => e.target.value && setWake({ kind: "after", step: e.target.value })}>
                    <option value="">More…</option>
                    {afters.slice(3).map((s) => (
                      <option key={s.code} value={s.code}>
                        {generatedCode(s.code) ? withoutCode(s.title) : `${s.code} ${s.title}`}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </span>
            {shown?.kind === "after" && <span className="t-small">{afters.find((s) => s.code === shown.step)?.title}</span>}
          </div>
        )}
        {room &&
          choice(
            <>
              <WakeGlyph kind="room" />
              When {projectTitle} is quiet
            </>,
            { kind: "room" },
            shown?.kind === "room",
            "room",
            true
          )}
        {choice(
          <>
            <WakeGlyph kind="someday" />
            Someday
            <span className="t-small park-note">asked again in {STIR_DAYS} days</span>
          </>,
          { kind: "someday" },
          shown?.kind === "someday",
          "someday",
          true
        )}
      </div>
      <label className="park-why">
        <span className="sr-only">Why, in a few words (optional)</span>
        <input type="text" maxLength={200} placeholder="Why, in a few words (optional)" value={why} onChange={(e) => setWhy(e.target.value)} />
      </label>
      {mates.length > 0 && (
        <label className="row-tight park-whole">
          <input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} />
          <span>
            The whole group: {step.group} ({mates.length + 1} steps)
          </span>
        </label>
      )}
      <div className="row">
        <button type="button" className="btn btn-primary grow" disabled={!shown || busy} onClick={submit}>
          {confirm}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onDone}>
          Cancel
        </button>
      </div>
      {error && <Problem error={error} />}
    </section>
  );
}
