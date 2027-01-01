import { useEffect, useRef, useState, type ReactNode } from "react";
import type { HandOver, NamedStep, NextStep, NextSteps, StillYours } from "../../../../src/loop/nextStep.ts";
import { dateChoices } from "../components/BackBurner.tsx";
import { Mark } from "../components/Mark.tsx";
import { ProjectGroups, ProjectName } from "../components/ProjectGroups.tsx";
import { Scope } from "../components/Scope.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { PRIORITY_STALE, priorityHref, useWorkPriority } from "../components/WorkPriority.tsx";
import { useAskAgain, useOverHttp, useRead, useSourceWithRefresh, useWrite } from "../client/data.tsx";
import { launchRefusal, mayAskAgain, pendingLaunch } from "../client/launchProgress.ts";
import { newLaunch, sendLaunch } from "../client/launchStep.ts";
import { homeReadsLive, useHomeReadRetry, useHomeReadsLive } from "../client/network.ts";
import { endVisit, placeIn, useNextVisit } from "../client/nextVisit.ts";
import { useLong } from "../client/useLong.ts";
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
import { Part } from "./NextPart.tsx";
import { OldAsks } from "./OldAsks.tsx";
import { Chevron } from "../components/Chevron.tsx";
import { plainTitle } from "./one.ts";

const BOXES = [5, 15, 30, 60];
/** A title longer than this is set a size smaller, so it stays a few lines. */
const LONG_TITLE = 48;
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
  useHomeReadRetry(overHttp, useAskAgain());
  const live = !overHttp || (fresh && priority.state === "ready");
  const long = useLong(!live);
  // A step is always shown with whose it is, so the projects are waited for too.
  const opening = priority.state === "reading" || (!!priority.data?.next && portfolio.state === "reading");
  if (!priority.data?.next || (!portfolio.data && portfolio.state === "reading")) {
    return (
      <section className="zen next-step" aria-busy={opening}>
        <div className="panel zen-panel stack">
          <h1 className="t-title zen-sentence">{opening ? "One moment." : "Arcadia can't pick a next step right now."}</h1>
          {!opening && <a className="btn btn-large" href={href({ name: "board", step: null, home: "full" })}>See the whole list</a>}
        </div>
      </section>
    );
  }
  const next = withoutCovered(priority.data.next, new Set(sites.flatMap(({ steps }) => steps)));
  return (
    <section className="zen next-step" aria-label="Your next step">
      {(long || (!live && priority.state === "error")) && <p className="panel t-small" role="status">{priority.state === "error" ? PRIORITY_STALE : "Saved status. Refresh before acting on it."}</p>}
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
      <section className="panel next-rest" aria-label="The rest">
        {byItselfWords(next) && (
          <Fold title={byItselfWords(next)!}>
            <Names steps={[...(next.started ?? []), ...next.hand.filter(({ starts }) => starts)]} projectOf={projectOf} />
            <a className="btn btn-quiet" href={portfolioSettingsHref("starts")}>Change this in Settings</a>
          </Fold>
        )}
        {next.behind.length > 0 && (
          <Fold title={next.behind.length === 1 ? "One later step waits its turn" : `${next.behind.length} later steps wait their turn`}>
            <Names steps={next.behind} projectOf={projectOf} />
          </Fold>
        )}
        {quiet > 0 && <p className="t-small">{quiet === 1 ? "One plan or idea" : `${quiet} plans and ideas`} from agents can wait for a quiet moment.</p>}
        <a className="btn" href={href({ name: "board", step: null, home: "full" })}>See the whole list</a>
      </section>
    </>
  );
}

/** What matters less, one row until it's wanted (DESIGN.md §5a, Folds). */
export function Fold({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="next-fold" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="row"><span className="grow">{title}</span><Chevron open={open} /></summary>
      <div className="stack">{children}</div>
    </details>
  );
}

/** Steps by name under their project, each opening on the list. */
function Names({ steps, projectOf }: { steps: NamedStep[]; projectOf: (slug: string) => ProjectSummary | null }) {
  return (
    <ProjectGroups items={steps} projectOf={projectOf} keyOf={({ code }) => code}>
      {(step) => <a className="row next-name" href={href({ name: "board", step: step.code })}><span className="grow">{plainTitle(step.title)}</span><Chevron open={false} /></a>}
    </ProjectGroups>
  );
}

/** The end of a sitting. Once said, it isn't said again on the next visit. */
export function Finished({ minutes, more, under = false, onMore }: { minutes: number; more: boolean; /** The page has a heading of its own. */ under?: boolean; onMore: () => void }) {
  const Heading = under ? "h2" : "h1";
  useEffect(endVisit, []);
  return (
    <div className="panel zen-panel stack">
      <Heading className="t-title row zen-sentence"><StatusGlyph status="done" size="lg" /><span>That's your {minutes} minutes.</span></Heading>
      <p className="zen-line">Nothing you picked is left to do.{more ? " The rest can wait." : ""}</p>
      {!under && <a className="btn btn-primary btn-large" href={href({ name: "board", step: null, home: "zen" })}>Back to calm</a>}
      {(more || under) && <button type="button" className={under ? "btn btn-primary btn-large" : "btn btn-quiet"} onClick={onMore}>{more ? "Keep going" : "OK"}</button>}
    </div>
  );
}

const hrefOf = (step: NextStep) => priorityHref({ target: step.target, project: step.project } as Parameters<typeof priorityHref>[0]);

/** One step, and three honest ways around it: another one, not this week, or not at all. */
export function Best({ step, lead, only, project, board, live, quiet, under = false, hear = true, onPass, onLeft, children }: { step: NextStep; lead: string | null; /** The page has a heading of its own. */ under?: boolean; /** False where the page itself says where the operator arrived. */ hear?: boolean; only: boolean; project: ProjectSummary | null; board: Board | null; live: boolean; quiet: boolean; onPass: () => void; onLeft: (did: Undo) => void; children?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  const overHttp = useOverHttp();
  useEffect(() => {
    // Another step took this one's place by a press or by being finished: it is heard. Arriving here is not a change.
    if (hear && first.current && document.activeElement === document.body) heading.current?.focus();
    first.current = false;
  }, []);
  const Title = under ? "h2" : "h1";
  return (
    <Scope kind="project" brand={project?.brand ?? null}>
      <div className="panel zen-panel stack" aria-labelledby="next-title" role="group">
        {children}
        {lead && <p className="sr-only">{lead}</p>}
        <ProjectName project={project} size="lg" />
        <div className="stack next-what">
          <Title id="next-title" className={`${plainTitle(step.title).length > LONG_TITLE ? "t-title" : "t-display"} zen-sentence`} ref={heading} tabIndex={-1}>{plainTitle(step.title)}</Title>
          <p className="zen-line">{step.why}</p>
        </div>
        {(step.minutes !== null || step.desk) && (
          <p className="row next-facts">
            {step.minutes !== null && <span className="t-heading">{minutesWords(step.minutes)}</span>}
            {step.desk && <span>Needs your Mac</span>}
          </p>
        )}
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
    <Fold title="Not now, or not me">
      <div className="stack next-ways">
        <button type="button" className="btn" disabled={off || asked === "asking" || !!pending[step.project]} onClick={() => void ask()}>Ask Arcadia to do it</button>
        {week && <button type="button" className="btn" disabled={off} onClick={() => mark({ park: { wake: { kind: "date", on: week.on.toISOString() } } }, `“${plainTitle(step.title)}” comes back ${week.label}.`, { park: null })}>{`Bring it back ${week.label}`}</button>}
        <button type="button" className="btn" disabled={off} onClick={() => mark(NOT_DOING, `“${plainTitle(step.title)}” is off your list.`, { done: false })}>I'm not doing this</button>
      </div>
      <p className="t-small">The last two take it off your list. Nothing is deleted.</p>
      {asked && <p className="t-small" role="status">{asked === "asking" ? "Asking now. You can carry on." : asked === "failed" ? "That didn't go through. Try again." : SENT[asked]}</p>}
      <Failed error={error} />
    </Fold>
  );
}

function Failed({ error }: { error: Error | null }) {
  return error && <p className="t-small" role="alert"><StatusGlyph status="failed" size="sm" /> {error.message}</p>;
}

export function Left({ did, live, onUndone }: { did: Undo; live: boolean; onUndone: () => void }) {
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
      <h2 id="next-sitting" className="t-title">How long do you have?</h2>
      <div className="row next-boxes">
        {BOXES.map((each) => <button key={each} type="button" className="btn" aria-pressed={minutes === each} onClick={() => setMinutes(minutes === each ? null : each)}>{each} min</button>)}
      </div>
      <div role="status" className="stack">
        {box && box.steps.length === 0 && <p className="zen-line">Nothing on your list is known to fit in {minutes} minutes.</p>}
        {box && box.steps.length > 0 && (
          <ul className="next-list">
            {box.steps.map((step) => (
              <Scope key={step.id} as="li" kind="project" brand={projectOf(step.project)?.brand ?? null} className="row next-fits">
                <Mark brand={projectOf(step.project)?.brand ?? null} size="lg" fallback={projectOf(step.project)?.title ?? "Project"} project={step.project} decorative />
                <span className="grow"><span className="next-title">{plainTitle(step.title)}</span><span className="t-small next-where">{projectOf(step.project)?.title ?? "A project"}</span></span>
                <span className="t-heading">{step.minutes! < 1 ? "1 min" : `${step.minutes} min`}</span>
              </Scope>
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

export type Undo = { line: string; undo: ((source: OperatorSource) => Promise<unknown>) | null };

/** What can leave the list before the operator does anything themselves. Each part says what its press does. */
function Shorter({ next, old, projectOf, board, live, open, onOpen }: { next: NextSteps; old: DecisionCard[]; projectOf: (slug: string) => ProjectSummary | null; board: Board | null; live: boolean; open: boolean; onOpen: (open: boolean) => void }) {
  const { run, busy, error } = useWrite();
  const [did, setDid] = useState<Undo | null>(null);
  const act = (fn: (source: OperatorSource) => Promise<unknown>, line: string, undo: Undo["undo"]) => void run(fn).then((value) => value !== undefined && setDid({ line, undo }));
  const off = busy || !live;
  return (
    <section className="next-shorter" aria-labelledby="next-shorter">
      <div className="panel zen-panel stack">
        <div className="stack">
          <h2 id="next-shorter" className="t-title">{clearTitle(next, old.length)}</h2>
          <p className="zen-line">{clearWords(next, old.length)}</p>
        </div>
        <button type="button" className="btn next-open" aria-expanded={open} onClick={() => onOpen(!open)}>{open ? "Close" : canLeave(next) + next.still.length + old.length === 1 ? "Look at it" : "Look at them"}</button>
        {open && did && (
          <p className="row" role="status">
            <span className="grow">{did.line}</span>
            {did.undo && <button type="button" className="btn" disabled={off} onClick={() => void run(did.undo!).then((value) => value !== undefined && setDid(null))}>Undo</button>}
          </p>
        )}
        {open && <Failed error={error} />}
      </div>
      {open && <>
        {toPress(next).length > 0 && <Hand hand={toPress(next)} projectOf={projectOf} board={board} live={live} />}
        {next.prepare.length > 0 && <Prepare steps={next.prepare} projectOf={projectOf} live={live} />}
        {next.finished.length > 0 && (
          <Part title={next.finished.length === 1 ? "Is this done?" : "Are these done?"} line={`You ticked every part of ${next.finished.length === 1 ? "it" : "them"}.`}>
            <ProjectGroups items={next.finished} projectOf={projectOf} keyOf={({ code }) => code}>
              {(step) => <>
                <p className="next-title">{plainTitle(step.title)}</p>
                <div className="row next-answers">
                  <button type="button" className="btn" disabled={off} onClick={() => act((source) => source.markStep(step.code, { done: true, ...(step.revision ? { expectedRevision: step.revision } : {}) }), "Marked done.", (source) => source.markStep(step.code, { done: false }))}>Yes, it's done</button>
                  <a className="btn btn-quiet" href={href({ name: "board", step: step.code })}>Look at it</a>
                </div>
              </>}
            </ProjectGroups>
          </Part>
        )}
        {next.still.length > 0 && (
          <Part title="Still yours to do?" line="Nobody has touched these for days.">
            <ProjectGroups items={next.still} projectOf={projectOf} keyOf={({ key }) => key}>
              {(group) => <Still group={group} off={off} act={act} earlier={!!board?.asides?.some(({ key }) => key === group.key)} />}
            </ProjectGroups>
          </Part>
        )}
        <OldAsks asks={old} projectOf={projectOf} live={live} />
      </>}
    </section>
  );
}

function Still({ group, off, act, earlier }: { /** Steps of this group were set aside before: bringing the group back would bring those too, so no Undo is offered for these alone. */ earlier: boolean; group: StillYours; off: boolean; act: (fn: (source: OperatorSource) => Promise<unknown>, line: string, undo: Undo["undo"]) => void }) {
  const days = Math.floor((Date.now() - Date.parse(group.since)) / 86_400_000);
  const many = group.codes.length > 1;
  return (
    <div className="stack">
      <p className="next-title">{group.label}<span className="t-small next-where">{`Untouched for ${days} days`}</span></p>
      <ul className="next-inside">{group.titles.map((title, index) => <li key={group.codes[index]}>{plainTitle(title)}</li>)}</ul>
      <div className="row next-answers">
        <button type="button" className="btn" disabled={off} onClick={() => act((source) => source.answerAsideAsk!(group.key, "keep"), "Kept on your list.", null)}>{many ? "Keep them" : "Keep it"}</button>
        <button type="button" className="btn" disabled={off} onClick={() => act((source) => source.answerAsideAsk!(group.key, "set-aside"), earlier ? "Set aside. Nothing is deleted. Focus can bring the group back." : "Set aside. Nothing is deleted.", earlier ? null : (source) => source.bringBackSteps!(group.key))}>{many ? "Set them aside" : "Set it aside"}</button>
      </div>
    </div>
  );
}

/** Agents' work that only waits for a press. One press starts what is ticked, one after another, and each refusal stays beside its own step. */
function Hand({ hand, projectOf, board, live }: { hand: HandOver[]; projectOf: (slug: string) => ProjectSummary | null; board: Board | null; live: boolean }) {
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
    <Part title={hand.length === 1 ? "An agent can do this" : "Agents can do these"} line={`${hand.length === 1 ? "It only needs" : "They only need"} your OK to start.`}>
      <ProjectGroups items={hand} projectOf={projectOf} keyOf={({ code }) => code}>
        {(step) => {
          const why = launchRefusal(step.code);
          return <>
            <label className="row next-pick">
              <input type="checkbox" checked={ticked(step)} disabled={sending} onChange={({ target }) => setTicks((was) => ({ ...was, [tickOf(step)]: target.checked }))} />
              <span className="grow"><span className="next-title">{handTitle(step)}</span>{step.held && <span className="t-small next-where">You left this for now.</span>}</span>
            </label>
            {why && <p className="t-small"><StatusGlyph status="waiting" size="sm" /> {why}</p>}
          </>;
        }}
      </ProjectGroups>
      {hand.some(({ deploys }) => deploys > 0) && <p className="t-small">Going live still asks you first: you see the exact command and press Allow.</p>}
      {blocked ? <p className="t-small">{blocked}</p> : (
        <button type="button" className="btn btn-primary btn-large" disabled={sending || !live || !board || chosen.length === 0} onClick={() => void start()}>
          {sending ? "Starting" : chosen.length === 1 ? "Start this one" : `Start these ${chosen.length}`}
        </button>
      )}
      {said && <p role="status">{said}</p>}
    </Part>
  );
}

/** Steps that arrived bare: the project's coordinator works out the time, the recommendation and the links first. */
function Prepare({ steps, projectOf, live }: { steps: NamedStep[]; projectOf: (slug: string) => ProjectSummary | null; live: boolean }) {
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
    <Part title={steps.length === 1 ? "This isn't ready for you" : "These aren't ready for you"} line={`${steps.length === 1 ? "It came" : "They came"} with no time and no recommendation. Arcadia should do that part first.`}>
      <ProjectGroups items={steps} projectOf={projectOf} keyOf={({ code }) => code}>
        {(step) => (
          <div className="row">
            <span className="grow next-title">{plainTitle(step.title)}</span>
            {asked[step.code] === (step.revision ?? "") && <span className="t-small">Asked</span>}
          </div>
        )}
      </ProjectGroups>
      {(left.length > 0 || sending) && <button type="button" className="btn btn-large" disabled={sending || !live} onClick={() => void ask()}>{sending ? "Asking now" : left.length === 1 ? "Get it ready for me" : "Get them ready for me"}</button>}
      {said && <p role="status">{said}</p>}
    </Part>
  );
}
