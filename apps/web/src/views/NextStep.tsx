import { useEffect, useRef, useState, type ReactNode } from "react";
import type { HandOver, NamedStep, NextStep, NextSteps, StillYours } from "../../../../src/loop/nextStep.ts";
import { dateChoices } from "../components/BackBurner.tsx";
import { Mark } from "../components/Mark.tsx";
import { Scope } from "../components/Scope.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { PRIORITY_STALE, priorityHref, useWorkPriority } from "../components/WorkPriority.tsx";
import { useBump, useOverHttp, useRead, useSourceWithRefresh, useWrite } from "../client/data.tsx";
import { launchRefusal, mayAskAgain, pendingLaunch } from "../client/launchProgress.ts";
import { newLaunch, sendLaunch } from "../client/launchStep.ts";
import { homeReadsLive, useHomeReadRetry, useHomeReadsLive } from "../client/network.ts";
import { endVisit, placeIn, useNextVisit } from "../client/nextVisit.ts";
import { href } from "../client/router.ts";
import { useSitesWaiting } from "../client/siteWaiting.ts";
import { useTalk } from "../client/talk.tsx";
import { usePhone } from "../client/ui.ts";
import { isAskCard, type Board, type DecisionCard, type OperatorSource, type ProjectSummary, type StepPatch } from "../contract/operator.ts";
import { NOT_DOING } from "../design/anotherWay.ts";
import { needsYouNow } from "../design/attention.ts";
import { byItselfWords, canClear, canLeave, clearTitle, clearWords, handTitle, minutesWords, oldAsks, startedWords, toPress } from "../design/nextWords.ts";
import { portfolioSettingsHref } from "../design/settingsRows.ts";
import { timeBox } from "../design/timeBox.ts";
import { OldAsks } from "./OldAsks.tsx";
import { plainTitle } from "./one.ts";

const BOXES = [5, 15, 30, 60];
const ASKED_KEY = "arcadia.next-step.asked";
const PREPARE_WORDS = "Please get this step ready for me: work out how long it takes, what you recommend and why, and the exact links or words I need. Then write that into the step.";
const DO_IT_WORDS = "Can Arcadia do this step instead of me? If it can, please take it over. If only I can do part of it, make the step just that part.";

/** A deploy step that publishing a waiting site covers isn't offered here as well (as on Zen's home). */
export function withoutCovered(next: NextSteps, covered: ReadonlySet<string>): NextSteps {
  return { ...next, hand: next.hand.filter(({ code }) => !covered.has(code)), order: next.order.filter(({ target }) => !(target.kind === "step" && covered.has(target.id))) };
}

/**
 * The next best step (docs/design/next-step/README.md): what can leave the
 * list first, then one step with an easy way to another, then the rest in
 * sittings that fit the time there is. The order and the sorting are the
 * host's (src/loop/nextStep.ts). Nothing leaves or is sent without a press, and
 * only agents' steps that put nothing live start without one (src/loop/selfStart.ts).
 */
export function NextStepPage() {
  const priority = useWorkPriority();
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const board = useRead("board", (s) => s.board());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const { sites } = useSitesWaiting();
  const overHttp = useOverHttp();
  const fresh = useHomeReadsLive();
  useHomeReadRetry(overHttp, useBump());
  const live = !overHttp || (fresh && priority.state === "ready");
  if (!priority.data?.next) {
    return (
      <section className="zen next-step" aria-busy={priority.state === "reading"}>
        <div className="panel zen-panel stack">
          <h1 className="t-title zen-sentence">{priority.state === "reading" ? "One moment." : "Arcadia can't pick a next step right now."}</h1>
          {priority.state !== "reading" && <a className="btn btn-large" href={href({ name: "board", step: null, home: "full" })}>See the whole list</a>}
        </div>
      </section>
    );
  }
  const next = withoutCovered(priority.data.next, new Set(sites.flatMap(({ steps }) => steps)));
  return (
    <section className="zen next-step" aria-label="Your next step">
      {!live && <p className="panel t-small" role="status">{priority.state === "error" ? PRIORITY_STALE : "Saved status. Refresh before acting on it."}</p>}
      <NextStepView next={next} projects={portfolio.data?.projects ?? []} board={board.data ?? null} live={live} requests={cards.data?.filter((card) => isAskCard(card) && needsYouNow(card))} />
    </section>
  );
}

export function NextStepView({ next, projects, board, live, requests = [] }: { next: NextSteps; projects: ProjectSummary[]; board: Board | null; live: boolean; /** Plans and ideas agents sent for an answer: counted here, never ranked among the steps. Old ones are asked about first. */ requests?: DecisionCard[] }) {
  const phone = usePhone();
  const [visit, setVisit] = useNextVisit();
  const [pruning, setPruning] = useState(false);
  /** The step that just left by "Not now, or not me": its place is taken at once, so its Undo lives here. */
  const [left, setLeft] = useState<Undo | null>(null);
  const projectOf = (slug: string) => projects.find((project) => project.slug === slug) ?? null;
  const { run } = visit;
  const old = oldAsks(requests, Date.now());
  const quiet = requests.length - old.length;
  const { going, list, index } = placeIn(next.order, visit);
  const current = list[index];
  // Passing over the last one comes back round to the first.
  const pass = () => setVisit({ skipped: list.every(({ id }) => id === current.id || visit.skipped.includes(id)) ? visit.skipped.filter((id) => !list.some((step) => step.id === id)) : [...visit.skipped, current.id] });
  return (
    <>
      {(canClear(next, old.length) || pruning) && <Shorter next={next} old={old} projectOf={projectOf} board={board} live={live} open={pruning} onOpen={setPruning} />}
      {left && <Left did={left} live={live} onUndone={() => setLeft(null)} />}
      {run && going.length === 0 ? (
        <Finished minutes={run.minutes} more={next.order.length > 0} onMore={() => setVisit({ run: null, skipped: [] })} />
      ) : current ? (
        <Best key={`${run ? "run:" : ""}${current.id}`} step={current} lead={run ? null : index === 0 ? "Your next best step" : "You could also do this"} only={list.length === 1} project={projectOf(current.project)} board={board} live={live} quiet={pruning} onPass={pass} onLeft={setLeft}>
          {run && (
            <p className="t-small row next-run" role="status">
              <span className="grow">{`Step ${run.ids.length - going.length + 1} of ${run.ids.length} in your ${run.minutes} minutes`}</span>
              <button type="button" className="btn btn-quiet" onClick={() => setVisit({ run: null, skipped: [] })}>Stop here</button>
            </p>
          )}
        </Best>
      ) : (
        <div className="panel zen-panel stack">
          <h1 className="t-title zen-sentence">Nothing is waiting for you to do yourself.</h1>
          {canLeave(next) > 0 && <p className="zen-line">What's above can go without you.</p>}
        </div>
      )}
      {!run && next.order.length > 1 && <Sitting order={next.order} phone={phone} live={live} projectOf={projectOf} onStart={(steps, minutes) => setVisit({ run: { ids: steps.map(({ id }) => id), minutes }, skipped: [] })} />}
      <div className="t-small panel next-rest">
        {byItselfWords(next) && (
          <details className="record">
            <summary>{byItselfWords(next)}</summary>
            <ul className="next-list">
              {[...(next.started ?? []), ...next.hand.filter(({ starts }) => starts)].map((step) => <li key={step.code}><a href={href({ name: "board", step: step.code })}>{plainTitle(step.title)}</a></li>)}
            </ul>
            <p><a href={portfolioSettingsHref("starts")}>Change this in Settings</a></p>
          </details>
        )}
        {next.behind.length > 0 && (
          <details className="record">
            <summary>{next.behind.length === 1 ? "One later step waits its turn" : `${next.behind.length} later steps wait their turn`}</summary>
            <ul className="next-list">
              {next.behind.map((step) => <li key={step.code}><a href={href({ name: "board", step: step.code })}>{plainTitle(step.title)}</a></li>)}
            </ul>
          </details>
        )}
        <p>
          {quiet > 0 && `${quiet === 1 ? "One plan or idea" : `${quiet} plans and ideas`} from agents can wait for a quiet moment. `}
          <a href={href({ name: "board", step: null, home: "full" })}>See the whole list</a>
        </p>
      </div>
    </>
  );
}

function Where({ project }: { project: ProjectSummary | null }) {
  return project && (
    <p className="t-heading row zen-where">
      <Mark brand={project.brand} size="md" fallback={project.title} project={project.slug} decorative />
      <span>{project.title}</span>
    </p>
  );
}

/** The end of a sitting. Once said, it isn't said again on the next visit. */
function Finished({ minutes, more, onMore }: { minutes: number; more: boolean; onMore: () => void }) {
  useEffect(endVisit, []);
  return (
    <div className="panel zen-panel stack">
      <h1 className="t-title row zen-sentence"><StatusGlyph status="done" size="lg" /><span>That's your {minutes} minutes.</span></h1>
      <p className="zen-line">Nothing you picked is left to do.{more ? " The rest can wait." : ""}</p>
      <a className="btn btn-primary btn-large" href={href({ name: "board", step: null, home: "zen" })}>Back to calm</a>
      {more && <button type="button" className="btn btn-quiet" onClick={onMore}>Keep going</button>}
    </div>
  );
}

const hrefOf = (step: NextStep) => priorityHref({ target: step.target, project: step.project } as Parameters<typeof priorityHref>[0]);

/** One step, and three honest ways around it: another one, not this week, or not at all. */
function Best({ step, lead, only, project, board, live, quiet, onPass, onLeft, children }: { step: NextStep; lead: string | null; only: boolean; project: ProjectSummary | null; board: Board | null; live: boolean; quiet: boolean; onPass: () => void; onLeft: (did: Undo) => void; children?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  const overHttp = useOverHttp();
  useEffect(() => {
    // Another step took this one's place by a press or by being finished: it is heard. Arriving here is not a change.
    if (first.current && document.activeElement === document.body) heading.current?.focus();
    first.current = false;
  }, []);
  const facts = [
    step.minutes === null ? "" : minutesWords(step.minutes),
    step.desk ? "Needs your Mac" : ""
  ].filter(Boolean).join(" · ");
  return (
    <Scope kind="project" brand={project?.brand ?? null}>
      <div className="panel zen-panel stack" aria-labelledby="next-title" role="group">
        {children}
        {lead && <p className="t-small next-lead">{lead}</p>}
        <Where project={project} />
        <h1 id="next-title" className="t-title zen-sentence" ref={heading} tabIndex={-1}>{plainTitle(step.title)}</h1>
        <p className="zen-line">{step.why}</p>
        {facts && <p className="t-small">{facts}</p>}
        <div className="stack zen-choices">
          <a className={`btn btn-large${quiet ? "" : " btn-primary"}`} href={hrefOf(step)} onClick={(event) => {
            if (overHttp && !homeReadsLive()) event.preventDefault();
          }}>{step.target.kind === "card" ? "Answer it" : "Do this now"}</a>
          {!only && <button type="button" className="btn btn-large" onClick={onPass}>Show me another</button>}
        </div>
        {step.target.kind === "step" && <NotForMe step={step} board={board} live={live} onLeft={onLeft} />}
      </div>
    </Scope>
  );
}

const SENT = { read: "Asked. The answer is in the project's conversation.", unread: "Saved. Nobody has read it yet, because the coordinator is off.", later: "Asked. No answer came back yet." };

function NotForMe({ step, board, live, onLeft }: { step: NextStep; board: Board | null; live: boolean; onLeft: (did: Undo) => void }) {
  const { run, busy, error } = useWrite();
  const { send, pending } = useTalk();
  const [asked, setAsked] = useState<"asking" | "failed" | keyof typeof SENT | null>(null);
  const code = step.target.id;
  const row = board?.steps.find((other) => other.code === code);
  const mark = (patch: StepPatch, line: string, back: StepPatch) => void run((source) => source.markStep(code, { ...patch, ...(step.revision ? { expectedRevision: step.revision } : {}) }))
    .then((saved) => saved && onLeft({ line, undo: (source) => source.markStep(code, back) }));
  const week = dateChoices(new Date())[0];
  const ask = async () => {
    setAsked("asking");
    const sent = await send(step.project, DO_IT_WORDS, { about: { kind: "step", code } });
    setAsked(!sent ? "failed" : sent.storedOnly ? "unread" : sent.reply ? "read" : "later");
  };
  if (!row) return null;
  const off = busy || !live;
  return (
    <details className="record">
      <summary>Not now, or not me</summary>
      <div className="stack next-ways">
        <button type="button" className="btn" disabled={off || asked === "asking" || !!pending[step.project]} onClick={() => void ask()}>Ask Arcadia to do it</button>
        {week && <button type="button" className="btn" disabled={off} onClick={() => mark({ park: { wake: { kind: "date", on: week.on.toISOString() } } }, `“${plainTitle(step.title)}” comes back ${week.label}.`, { park: null })}>{`Bring it back ${week.label}`}</button>}
        <button type="button" className="btn" disabled={off} onClick={() => mark(NOT_DOING, `“${plainTitle(step.title)}” is off your list.`, { done: false })}>I'm not doing this</button>
      </div>
      <p className="t-small">The last two take it off your list. Nothing is deleted.</p>
      {asked && <p className="t-small" role="status">{asked === "asking" ? "Asking now. You can carry on." : asked === "failed" ? "That didn't go through. Try again." : SENT[asked]}</p>}
      <Failed error={error} />
    </details>
  );
}

function Failed({ error }: { error: Error | null }) {
  return error && <p className="t-small" role="alert"><StatusGlyph status="failed" size="sm" /> {error.message}</p>;
}

function Left({ did, live, onUndone }: { did: Undo; live: boolean; onUndone: () => void }) {
  const { run, busy, error } = useWrite();
  return (
    <div className="panel next-left">
      <p className="row t-small" role="status">
        <span className="grow">{did.line}</span>
        <button type="button" className="btn" disabled={busy || !live} onClick={() => void run(did.undo!).then((value) => value && onUndone())}>Undo</button>
      </p>
      <Failed error={error} />
    </div>
  );
}

/** The rest in one sitting: pick the time there is, see exactly what fits, then go through it. */
function Sitting({ order, phone, live, projectOf, onStart }: { order: NextStep[]; phone: boolean; live: boolean; projectOf: (slug: string) => ProjectSummary | null; onStart: (steps: NextStep[], minutes: number) => void }) {
  const [minutes, setMinutes] = useState<number | null>(null);
  const box = minutes === null ? null : timeBox(order, minutes, phone);
  const atDesk = phone && order.some(({ desk }) => desk);
  return (
    <section className="panel zen-panel stack" aria-labelledby="next-sitting">
      <h2 id="next-sitting" className="t-heading">How long do you have?</h2>
      <div className="row next-boxes">
        {BOXES.map((each) => <button key={each} type="button" className="btn" aria-pressed={minutes === each} onClick={() => setMinutes(minutes === each ? null : each)}>{each} min</button>)}
      </div>
      <div role="status" className="stack">
        {box && box.steps.length === 0 && <p className="zen-line">Nothing on your list is known to fit in {minutes} minutes.</p>}
        {box && box.steps.length > 0 && (
          <ul className="next-list">
            {box.steps.map((step) => (
              <li key={step.id} className="row">
                <span className="grow">{plainTitle(step.title)}<span className="t-small next-where">{projectOf(step.project)?.title}</span></span>
                <span className="t-small">{step.minutes! < 1 ? "1 min" : `${step.minutes} min`}</span>
              </li>
            ))}
          </ul>
        )}
        {box && (box.untimed > 0 || atDesk) && (
          <p className="t-small">{[
            box.untimed > 0 && `${box.untimed === 1 ? "One step has" : `${box.untimed} steps have`} no time on ${box.untimed === 1 ? "it" : "them"}, so ${box.untimed === 1 ? "it isn't" : "they aren't"} counted here.`,
            atDesk && "What needs your Mac is left out on a phone."
          ].filter(Boolean).join(" ")}</p>
        )}
      </div>
      {box && box.steps.length > 0 && <button type="button" className="btn btn-large" disabled={!live} onClick={() => onStart(box.steps, minutes!)}>{box.steps.length === 1 ? "Start with this" : `Start these ${box.steps.length}`}</button>}
    </section>
  );
}

/** The steps already sent to be prepared, by the wording that was sent: a reworded step can be sent again. */
function useAsked(): [Record<string, string>, (code: string, revision: string) => void] {
  const [asked, setAsked] = useState<Record<string, string>>(() => {
    try {
      return (JSON.parse(localStorage.getItem(ASKED_KEY) ?? "{}") as Record<string, string> | null) ?? {};
    } catch {
      return {};
    }
  });
  return [asked, (code, revision) => setAsked((was) => {
    const now = { ...was, [code]: revision };
    try {
      localStorage.setItem(ASKED_KEY, JSON.stringify(now));
    } catch {
      // It still lasts while the screen is open.
    }
    return now;
  })];
}

type Undo = { line: string; undo: ((source: OperatorSource) => Promise<unknown>) | null };

/** What can leave the list before the operator does anything themselves. Each part says what its press does. */
function Shorter({ next, old, projectOf, board, live, open, onOpen }: { next: NextSteps; old: DecisionCard[]; projectOf: (slug: string) => ProjectSummary | null; board: Board | null; live: boolean; open: boolean; onOpen: (open: boolean) => void }) {
  const { run, busy, error } = useWrite();
  const [did, setDid] = useState<Undo | null>(null);
  const named = (slug: string) => projectOf(slug)?.title ?? "A project";
  const act = (fn: (source: OperatorSource) => Promise<unknown>, line: string, undo: Undo["undo"]) => void run(fn).then((value) => value !== undefined && setDid({ line, undo }));
  const off = busy || !live;
  return (
    <section className="panel zen-panel stack next-shorter" aria-labelledby="next-shorter">
      <div>
        <h2 id="next-shorter" className="t-heading">{clearTitle(next, old.length)}</h2>
        <p className="t-small">{clearWords(next, old.length)}</p>
      </div>
      <button type="button" className="btn next-open" aria-expanded={open} onClick={() => onOpen(!open)}>{open ? "Close" : canLeave(next) + next.still.length + old.length === 1 ? "Look at it" : "Look at them"}</button>
      {open && <>
        {did && (
          <p className="row t-small" role="status">
            <span className="grow">{did.line}</span>
            {did.undo && <button type="button" className="btn" disabled={off} onClick={() => void run(did.undo!).then((value) => value !== undefined && setDid(null))}>Undo</button>}
          </p>
        )}
        {toPress(next).length > 0 && <Hand hand={toPress(next)} named={named} board={board} live={live} />}
        {next.prepare.length > 0 && <Prepare steps={next.prepare} named={named} live={live} />}
        {next.finished.map((step) => (
          <div key={step.code} className="stack next-part">
            <p>{`You ticked every part of “${plainTitle(step.title)}” for ${named(step.project)}. Is it done?`}</p>
            <div className="row">
              <button type="button" className="btn" disabled={off} onClick={() => act((source) => source.markStep(step.code, { done: true, ...(step.revision ? { expectedRevision: step.revision } : {}) }), "Marked done.", (source) => source.markStep(step.code, { done: false }))}>Yes, it's done</button>
              <a className="btn btn-quiet" href={href({ name: "board", step: step.code })}>Look at it</a>
            </div>
          </div>
        ))}
        {next.still.map((group) => <Still key={group.key} group={group} name={named(group.project)} off={off} act={act} earlier={!!board?.asides?.some(({ key }) => key === group.key)} />)}
        <OldAsks asks={old} named={named} live={live} />
        <Failed error={error} />
      </>}
    </section>
  );
}

function Still({ group, name, off, act, earlier }: { /** Steps of this group were set aside before: bringing the group back would bring those too, so no Undo is offered for these alone. */ earlier: boolean; group: StillYours; name: string; off: boolean; act: (fn: (source: OperatorSource) => Promise<unknown>, line: string, undo: Undo["undo"]) => void }) {
  const days = Math.floor((Date.now() - Date.parse(group.since)) / 86_400_000);
  const many = group.codes.length > 1;
  return (
    <div className="stack next-part">
      <p>{`Nobody has touched “${group.label}” for ${name} in ${days} days. ${many ? `Are its ${group.codes.length} steps` : "Is its step"} still yours to do?`}</p>
      <ul className="next-list t-small">{group.titles.map((title, index) => <li key={group.codes[index]}>{plainTitle(title)}</li>)}</ul>
      <div className="row">
        <button type="button" className="btn" disabled={off} onClick={() => act((source) => source.answerAsideAsk!(group.key, "keep"), "Kept on your list.", null)}>{many ? "Keep them" : "Keep it"}</button>
        <button type="button" className="btn" disabled={off} onClick={() => act((source) => source.answerAsideAsk!(group.key, "set-aside"), earlier ? "Set aside. Nothing is deleted. Focus can bring the group back." : "Set aside. Nothing is deleted.", earlier ? null : (source) => source.bringBackSteps!(group.key))}>{many ? "Set them aside" : "Set it aside"}</button>
      </div>
    </div>
  );
}

/** Agents' work that only waits for a press. One press starts what is ticked, one after another, and each refusal stays beside its own step. */
function Hand({ hand, named, board, live }: { hand: HandOver[]; named: (slug: string) => string; board: Board | null; live: boolean }) {
  const { source, refresh } = useSourceWithRefresh();
  // What the operator chose to leave for now starts unticked.
  const [ticks, setTicks] = useState<Readonly<Record<string, boolean>>>({});
  // A tick from before it was put on hold doesn't count after.
  const tickOf = ({ code, held }: HandOver) => `${code}${held ? ":held" : ""}`;
  const ticked = (step: HandOver) => ticks[tickOf(step)] ?? !step.held;
  const [sending, setSending] = useState(false);
  const [said, setSaid] = useState("");
  const blocked = board && (!board.launch.on ? board.launch.reason ?? "Starting agents is off on this computer." : board.killed ? "The OFF switch is set, so nothing starts." : null);
  const chosen = hand.filter(ticked);
  const start = async () => {
    if (!board) return;
    setSending(true);
    const count = { started: 0, refused: 0, unknown: 0, changed: 0 };
    for (const { code, revision } of chosen) {
      const step = board.steps.find((other) => other.code === code);
      // Only what was read on screen starts: a step reworded since waits for another look.
      if (!step || step.selectionRevision !== revision) {
        count.changed++;
        continue;
      }
      // An earlier press nobody knows the end of is asked again with its own key, never as a second start.
      const earlier = pendingLaunch(code);
      const entry = mayAskAgain(step, earlier) ? earlier : newLaunch(step);
      if (!entry) continue;
      const answer = await sendLaunch(source, step, entry);
      if (answer) count[answer.kind === "saved" ? "started" : answer.kind === "refused" ? "refused" : "unknown"]++;
    }
    setSaid(startedWords(count) || "Nothing new started. Here is the newest list.");
    setSending(false);
    refresh();
  };
  return (
    <div className="stack next-part">
      <p>An agent can do {hand.length === 1 ? "this" : "these"}. {hand.length === 1 ? "It only needs" : "They only need"} your OK to start.</p>
      <ul className="next-list">
        {hand.map((step) => {
          const why = launchRefusal(step.code);
          return (
            <li key={step.code}>
              <label className="row next-pick">
                <input type="checkbox" checked={ticked(step)} disabled={sending} onChange={({ target }) => setTicks((was) => ({ ...was, [tickOf(step)]: target.checked }))} />
                <span className="grow">{handTitle(step)}<span className="t-small next-where">{named(step.project)}{step.held ? ". You left this for now." : ""}</span></span>
              </label>
              {why && <p className="t-small"><StatusGlyph status="waiting" size="sm" /> {why}</p>}
            </li>
          );
        })}
      </ul>
      {hand.some(({ deploys }) => deploys > 0) && <p className="t-small">Going live still asks you first: you see the exact command and press Allow.</p>}
      {blocked ? <p className="t-small">{blocked}</p> : (
        <button type="button" className="btn btn-primary btn-large" disabled={sending || !live || !board || chosen.length === 0} onClick={() => void start()}>
          {sending ? "Starting" : chosen.length === 1 ? "Start this one" : `Start these ${chosen.length}`}
        </button>
      )}
      {said && <p className="t-small" role="status">{said}</p>}
    </div>
  );
}

/** Steps that arrived bare: the project's coordinator works out the time, the recommendation and the links first. */
function Prepare({ steps, named, live }: { steps: NamedStep[]; named: (slug: string) => string; live: boolean }) {
  const { send } = useTalk();
  const [asked, remember] = useAsked();
  const [sending, setSending] = useState(false);
  const [said, setSaid] = useState("");
  const left = steps.filter(({ code, revision }) => asked[code] !== (revision ?? ""));
  const ask = async () => {
    setSending(true);
    let [sent, unread, failed] = [0, 0, 0];
    // One at a time: a project's coordinator answers one message before the next.
    for (const { code, project, revision } of left) {
      const result = await send(project, PREPARE_WORDS, { about: { kind: "step", code }, quiet: true });
      // Sent, but no answer came or only an error did: it can be asked again.
      if (!result || result.reply === null || result.reply?.from.kind === "system") failed++;
      else {
        remember(code, revision ?? "");
        sent++;
        if (result.storedOnly) unread++;
      }
    }
    setSending(false);
    setSaid(failed ? `${failed === 1 ? "One" : failed} didn't go through. Try again.` : unread ? "Saved. Nobody has read it yet, because the coordinator is off." : sent === 1 ? "Asked. It comes back to you when it's ready." : "Asked. They come back to you when they're ready.");
  };
  return (
    <div className="stack next-part">
      <p>{steps.length === 1 ? "This came" : "These came"} to you with no time and no recommendation. Arcadia should do that part first.</p>
      <ul className="next-list">
        {steps.map((step) => (
          <li key={step.code} className="row">
            <span className="grow">{plainTitle(step.title)}<span className="t-small next-where">{named(step.project)}</span></span>
            {asked[step.code] === (step.revision ?? "") && <span className="t-small">Asked</span>}
          </li>
        ))}
      </ul>
      {(left.length > 0 || sending) && <button type="button" className="btn btn-large" disabled={sending || !live} onClick={() => void ask()}>{sending ? "Asking now" : left.length === 1 ? "Get it ready for me" : "Get them ready for me"}</button>}
      {said && <p className="t-small" role="status">{said}</p>}
    </div>
  );
}
