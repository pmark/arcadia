import { useEffect, useRef, useState } from "react";
import { HelpOverTime } from "../components/HelpOverTime.tsx";
import { actionText, StepAdvice, StepDestination, StepEstimateNote } from "../components/StepAdvice.tsx";
import { instructionMinutes } from "../../../../src/loop/instructions.ts";
import type { Board, BoardInstruction, BoardStep, Brand, DecisionCard, OperatorSource, Persona, Portfolio, StepPatch } from "../contract/operator.ts";
import { useOverHttp, useWrite } from "../client/data.tsx";
import { backTarget, leaveStep, useTrail } from "../client/back.ts";
import { go, href } from "../client/router.ts";
import { boardStepStatus, isStepDone } from "../design/status.ts";
import { prLine, prStatus } from "../design/prs.ts";
import { DecisionCardView } from "../components/DecisionCardView.tsx";
import { ExtLink } from "../components/ExtLink.tsx";
import { Insignia } from "../components/Insignia.tsx";
import { Mark } from "../components/Mark.tsx";
import { Route } from "../components/Route.tsx";
import { Scope } from "../components/Scope.tsx";
import { SheetBack } from "../components/BackButton.tsx";
import { TapFold } from "../components/TapRow.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { CopyBlock } from "../components/CopyBlock.tsx";
import { PreparedMessage, SentQuestion, WaitingForReply } from "../components/PreparedMessage.tsx";
import { AnotherWayOffer } from "../components/AnotherWay.tsx";
import { anotherWay, NOT_DOING } from "../design/anotherWay.ts";
import { awaitedPart, sentPatch } from "../design/preparedMessage.ts";
import { Failed } from "../components/Reading.tsx";
import { KindTag, LAUNCH_COMMAND, LaunchProgressView, StepAction, StepGlyph, StepStatus, ago, latestLine, preparationFor, remembered, shownCode } from "./Focus.tsx";
import { ticksAfterSave, ticksFromBoard, type Ticks } from "./ticks.ts";
import { launchProgress, useLaunchRefusal, usePendingLaunch } from "../client/launchProgress.ts";
import { InlineAsk } from "../components/InlineAsk.tsx";
import { SetUpProject } from "../components/SetUpProject.tsx";
import { aboutLabel } from "../client/ask.ts";
import { Markdown } from "../components/Markdown.tsx";
import { useSheetFocus } from "../components/useSheetFocus.ts";
import { BackMark, ParkPanel, ParkQuestion, wakeSentence } from "../components/BackBurner.tsx";
import { cameBackRecently } from "../../../../src/loop/backBurner.ts";
import { waitFacts } from "../design/waitFacts.ts";
import { useStepSelection } from "../client/stepSelection.ts";
import { useHandoff } from "../client/handoff.ts";
import { useVoice } from "../voice/VoiceProvider.tsx";
import { cantDoNow, deferralPatch, keepsSentence } from "../design/cantDoNow.ts";
import { PassingIdea } from "../components/PassingIdea.tsx";
import { HandledElsewhere } from "../components/SetAside.tsx";
import { OpenStepRecord } from "./WorkingRecord.tsx";
import { httpProjectSite } from "../client/projectSite.ts";
import type { ProjectSiteView } from "../contract/projectSite.ts";

/**
 * One board step, opened over the board in the Overlay layer. The
 * operator's own steps read as a calm, numbered instruction set, one step
 * in focus at a time; an agent's step shows what done means, its latest
 * news, its card if it has one, and Launch.
 */
export function StepSheet(props: StepSheetProps) {
  return <SelectedStepSheet key={props.code} {...props} />;
}

type StepSheetProps = {
  code: string;
  board: Board;
  brand: Brand | null;
  people: Persona[];
  cards: DecisionCard[];
  portfolio: Portfolio | null;
};

function SelectedStepSheet({
  code,
  board,
  brand,
  people,
  cards,
  portfolio
}: StepSheetProps) {
  const overHttp = useOverHttp();
  const { step, stale, review, adopt } = useStepSelection(code, board.steps.find((s) => s.code === code));
  const mark: MarkStep = async (source, patch) => {
    const saved = await source.markStep(code, { ...patch, expectedRevision: step?.selectionRevision });
    adopt(saved, patch.restoreWording);
    return saved;
  };
  // Return to the place that opened the step, including Zen. A standalone link closes onto Focus.
  const previous = backTarget(useTrail());
  const close = () => go(previous.name === "next" || (previous.name === "board" && !previous.step) ? previous : { name: "board", step: null, focus: remembered.focus, home: "full" });
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  // Focus moves in, Tab stays inside, and focus goes back on close.
  useSheetFocus(ref, code);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Sent, and waiting for someone's reply: the operator's part is over for now.
  const waiting = !!board.preparedSteps && !!step?.parked?.waitingOn && !step.doneAt;
  // Finished, here or by someone else: it says so and asks nothing more.
  const ended = !!board.preparedSteps && step?.kind === "you" && !!step.doneAt;
  // Taking the send back, a reply, or Undo swaps the closing screen for the step: focus lands on its title.
  const closing = waiting || ended;
  const wasClosing = useRef(closing);
  useEffect(() => {
    const title = wasClosing.current && !closing ? ref.current?.querySelector<HTMLElement>("#step-title") : null;
    if (title) {
      title.tabIndex = -1;
      title.focus();
    }
    wasClosing.current = closing;
  }, [closing]);
  const recordable = !!step && !closing && !step.parked && !isStepDone(step);
  const [ideasKept, setIdeasKept] = useState(0);
  const project = step ? board.projects.find((p) => p.slug === step.project) : undefined;
  const pending = usePendingLaunch(code);
  const launchedNow = step && pending ? launchProgress(step, pending) : null;
  const launched = launchedNow?.attempt ? launchedNow : null;
  // The host's refusal of this page's last press, kept when the refusal itself changed the step (an OFF switch, say).
  const refused = useLaunchRefusal(code);
  return (
    <>
      <div className="scrim" onClick={close} aria-hidden="true" />
      <Scope kind="project" brand={brand}>
        <div className="sheet sheet-wide stack-group" role="dialog" aria-modal="true" aria-labelledby="step-title" tabIndex={-1} ref={ref}>
          {/* One line at any width: Back and Close keep their room, only the project's name truncates (visually). */}
          <div className="spread sheet-head">
            <span className="row-tight">
              <SheetBack />
              <Mark brand={brand} size="md" fallback={project?.title ?? code} project={step?.project} />
              <span className="t-heading sheet-place" title={project?.title}>
                {project?.title ?? ""}
              </span>
              {shownCode(code) && <span className="t-small">{` · ${code}`}</span>}
            </span>
            <button type="button" className="btn btn-quiet" onClick={close} aria-label="Close">
              <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3.5 3.5 L12.5 12.5 M12.5 3.5 L3.5 12.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          <SheetShowOnBigScreen />
          {!step ? (
            <Failed error={new Error(`${code} isn't on the board any more.`)} />
          ) : ended ? (
            <Ended step={step} mark={mark} onClose={close} />
          ) : stale ? (
            <div className="stack" role={launched ? undefined : "status"}>
              {launched ? (
                <>
                  {/* This device's own launch, matched to its attempt: shown read-only, while any new press still waits for review. */}
                  <h2 id="step-title">{step.title}</h2>
                  <LaunchProgressView progress={launched} full />
                  <p className="t-small" style={{ margin: 0 }}>The step moved on since you pressed. Review it again before doing anything more.</p>
                </>
              ) : (
                <h2 id="step-title">This step changed.</h2>
              )}
              {refused && (
                <p className="t-small" role="alert">
                  <StatusGlyph status="failed" size="sm" /> {refused}
                </p>
              )}
              <button type="button" className="btn" onClick={review}>Review this step again</button>
            </div>
          ) : waiting ? (
            <Waiting step={step} mark={mark} onClose={close} />
          ) : step.kind === "you" ? (
            <Instructions key={step.selectionRevision} step={step} board={board} mark={mark} canAsk={!!portfolio?.projects.some((p) => p.slug === step.project)} ask={<StepAsk step={step} board={board} portfolio={portfolio} />} />
          ) : (
            <AgentStep step={step} board={board} people={people} cards={cards} portfolio={portfolio} mark={mark} onSaved={adopt} ask={<StepAsk step={step} board={board} portfolio={portfolio} />} />
          )}
          {step && !stale && !closing && !isStepDone(step) && step.code.toUpperCase().startsWith("DEPLOY-") && <SitePublishLink slug={step.project} />}
          {/* Back burner comes after the task's own instructions: the work first, putting it off second. */}
          {overHttp && step && recordable && !stale && (board.preparedSteps && step.kind === "you"
            ? <TapFold title="Notes and history"><OpenStepRecord step={step} ideasKept={ideasKept} /></TapFold>
            : <OpenStepRecord step={step} ideasKept={ideasKept} />)}
          {/* Outside the record's own conditions: words being typed outlast a step that changes or finishes meanwhile. */}
          {overHttp && <div className="row"><PassingIdea project={step && recordable ? { slug: step.project, title: project?.title ?? step.project, beside: `step:${code}` } : undefined} onKept={() => setIdeasKept((n) => n + 1)} /></div>}
          {step && !stale && !closing && <ParkPanel key={`park-${step.code}`} step={step} board={board} offer={!board.preparedSteps || step.kind !== "you"} onSaved={adopt} />}
        </div>
      </Scope>
    </>
  );
}

/**
 * On a paired phone, the sheet covers the app's own "Show on big screen" bar, so the
 * sheet carries the same move inside its dialog (zen-handoffs). Moving the view reads
 * only: it ticks, answers and acknowledges nothing.
 */
function SheetShowOnBigScreen() {
  const handoff = useHandoff();
  const voice = useVoice();
  if (handoff.side !== "remote" || handoff.viewOn !== "phone") return null;
  return (
    <div className="row" role="group" aria-label="Big screen">
      <button type="button" className="btn" onClick={() => voice?.say(handoff.move("stage"))}>
        Show on big screen <span aria-hidden="true">↑</span>
      </button>
    </div>
  );
}

/** "Ask about this" for a step: its Project's coordinator gets the step, the line in focus and any screenshot. */
function StepAsk({ step, board, portfolio }: { step: BoardStep; board: Board; portfolio: Portfolio | null }) {
  const summary = portfolio?.projects.find((p) => p.slug === step.project);
  const title = summary?.title ?? board.projects.find((p) => p.slug === step.project)?.title ?? step.project;
  const ticked = new Set(step.checked ?? []);
  const at = step.kind === "you" ? (step.instructions ?? []).findIndex((_, i) => !ticked.has(i)) : -1;
  const about = { kind: "step" as const, code: step.code, ...(at >= 0 ? { at } : {}) };
  return <InlineAsk key={step.code} slug={step.project} projectTitle={title} registered={!!summary} about={about} label={aboutLabel(about, { step })} />;
}

/* ---------- The operator's own step: the instruction view ---------- */

type MarkStep = (source: OperatorSource, patch: StepPatch) => Promise<BoardStep>;

/** The same operator instructions and revision check, with a receipt in place of a route change. */
export function InlinePreparedStep({ code, board, live, canAsk, onSaved, onClose }: {
  code: string;
  board: Board;
  live: boolean;
  canAsk: boolean;
  onSaved: (step: BoardStep) => void;
  onClose: () => void;
}) {
  const { step, stale, review, adopt } = useStepSelection(code, board.steps.find((item) => item.code === code && item.kind === "you"));
  const { run, busy, error } = useWrite();
  const heading = useRef<HTMLHeadingElement>(null);
  const phase = !step ? "missing" : step.doneAt ? "done" : stale ? "changed" : step.parked ? "parked" : "open";
  useEffect(() => {
    if (!(document.activeElement instanceof HTMLTextAreaElement)) heading.current?.focus();
  }, [phase]);
  const mark: MarkStep = async (source, patch) => {
    if (!live || !step || stale) throw new Error("Review the current step before changing it.");
    const saved = await source.markStep(code, { ...patch, expectedRevision: step.selectionRevision });
    adopt(saved, patch.restoreWording);
    onSaved(saved);
    return saved;
  };
  const current = live && !stale;
  const waiting = phase === "parked" && !!step?.parked?.waitingOn;
  const receipt = phase === "done" || waiting;
  return (
    <section className="panel zen-panel stack" aria-labelledby={receipt ? "step-title" : "one-step-title"}>
      {!receipt && <h1 className="t-title zen-sentence" id="one-step-title" tabIndex={-1} ref={heading}>{step?.title ?? "This step is unavailable."}</h1>}
      {!live && <p role="status">Checking for current work.</p>}
      {step && phase === "changed" && (
        <>
          <p role="status">This step changed.</p>
          <button type="button" className="btn" disabled={!live} onClick={review}>Review this step again</button>
        </>
      )}
      {step && phase === "open" && (
        <Instructions step={step} board={board} mark={mark} canAsk={canAsk} ask={null} inline disabled={!current} />
      )}
      {step && phase === "done" && <Ended step={step} mark={mark} onClose={onClose} disabled={!current} />}
      {step?.parked && phase === "parked" && (waiting ? (
        <WaitingForReply step={step} busy={busy || !current} error={error} onMark={(patch) => void run((source) => mark(source, patch))} onClose={onClose} />
      ) : (
        <>
          <p role="status">Put off. It {wakeSentence(step)}.</p>
          <button type="button" className="btn" disabled={busy || !current} onClick={() => void run((source) => mark(source, { park: null }))}>Undo</button>
          {error && <p role="alert">{error.message}</p>}
        </>
      ))}
      {!receipt && <button type="button" className="btn btn-quiet" onClick={onClose}>Close</button>}
    </section>
  );
}

/** The step's message went out: what it waits for, in place of its instructions. */
function Waiting({ step, mark, onClose }: { step: BoardStep; mark: MarkStep; onClose: () => void }) {
  const { run, busy, error } = useWrite();
  return <WaitingForReply step={step} busy={busy} error={error} onMark={(patch) => void run((s) => mark(s, patch))} onClose={onClose} />;
}

/** The step is finished, or let go: what that means, what it asked, and the way back. */
function Ended({ step, mark, onClose, disabled }: { step: BoardStep; mark: MarkStep; onClose: () => void; disabled?: boolean }) {
  const { run, busy, error } = useWrite();
  const heading = useRef<HTMLHeadingElement>(null);
  // The pressed button went away: the reader lands on what it did.
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const letGo = !!step.letGo;
  return (
    <section className="stack" aria-labelledby="step-title">
      <h2 id="step-title" className="t-title" tabIndex={-1} ref={heading}>
        {step.title}
      </h2>
      <div role="status" className="stack">
        <span className="row-tight">
          <StatusGlyph status={letGo ? "idle" : "done"} size="lg" label={letGo ? "Let go" : "Done"} />
          <strong>{letGo ? (step.letGo!.why ?? "Let go.").replace(/\.$/, "") : `Done ${ago(step.doneAt!)}`}</strong>
        </span>
        <p style={{ margin: 0 }}>
          {letGo ? `Arcadia won't bring this up again.${step.planTask ? " Its plan carries on without it." : ""}` : "Nothing more is needed from you on this."}
        </p>
      </div>
      <button type="button" className="btn btn-primary btn-large" onClick={onClose}>
        Close
      </button>
      <div className="row">
        <button type="button" className="btn btn-quiet" disabled={busy || disabled} onClick={() => void run((s) => mark(s, { done: false }))}>
          Undo
        </button>
      </div>
      {!!step.instructions?.length && (
        <details className="t-small">
          <summary>What it asked</summary>
          <ol>
            {step.instructions.map((line, i) => (
              <li key={i}>{actionText(line)} <StepDestination line={line} /></li>
            ))}
          </ol>
        </details>
      )}
      {error && (
        <p className="t-small" role="alert">
          <StatusGlyph status="failed" size="sm" /> {error.message}
        </p>
      )}
    </section>
  );
}

/** The last rewrite of this step, why, and the way back to the words before it. */
function Reworded({ step, busy, onRestore }: { step: BoardStep; busy: boolean; onRestore: () => void }) {
  const last = step.revisions?.at(-1);
  if (!last || step.doneAt) return null;
  return (
    <details className="t-small">
      <summary>This step was reworded</summary>
      <div className="stack">
        <p style={{ margin: 0 }}>{last.why}</p>
        <p style={{ margin: 0 }}>Before: “{last.title}”</p>
        <button type="button" className="btn" disabled={busy} onClick={onRestore}>
          Put the earlier wording back
        </button>
      </div>
    </details>
  );
}

function Instructions({ step, board, ask, canAsk, mark, inline, disabled }: { step: BoardStep; board?: Board; ask: React.ReactNode; canAsk: boolean; mark: MarkStep; inline?: boolean; disabled?: boolean }) {
  const { run, busy: saving, error } = useWrite();
  const busy = saving || !!disabled;
  const lines = step.instructions ?? [];
  const subtotal = !step.minutes && step.planTask ? instructionMinutes(lines) : undefined;
  // Ticks follow the board until this sheet saves; then its own saved answer stays in charge (see ticks.ts).
  const serverTicks = JSON.stringify([step.checked ?? [], step.checkedAt ?? null]);
  const [ticks, setTicks] = useState<Ticks>(() => ticksFromBoard(null, step.checked ?? [], step.checkedAt));
  useEffect(() => {
    const [fromBoard, at] = JSON.parse(serverTicks) as [number[], string | null];
    setTicks((prev) => ticksFromBoard(prev, fromBoard, at));
  }, [serverTicks]);
  const checked = new Set(ticks.ticks);
  const current = lines.findIndex((_, i) => !checked.has(i));
  const allDone = current === -1;
  const prepared = !!board?.preparedSteps && !step.doneAt;
  // Back after waiting for a reply that may not have come: waiting longer is one tap away, and still not a postponement.
  const awaited = prepared ? awaitedPart(step, ticks.ticks) : null;
  // Put off twice already: one different way, beside Later. Not while a reply is what's missing.
  const way = prepared && awaited === null ? anotherWay(step, ticks.ticks, canAsk) : null;
  const later = !step.doneAt && board ? <CantDoNowPanel step={step} board={board} mark={mark} ticks={ticks.ticks} inline={inline} disabled={busy} /> : null;
  const folded = prepared && !inline;
  const notDoing = () => void run((s) => mark(s, NOT_DOING));
  const [waitLonger, setWaitLonger] = useState(false);
  const noReply = useRef<HTMLButtonElement>(null);
  const stopWaitLonger = () => {
    setWaitLonger(false);
    requestAnimationFrame(() => noReply.current?.focus());
  };
  const list = useRef<HTMLOListElement>(null);
  const toggle = (i: number) => {
    // The pressed "Done" goes away with its part: keep focus on the next part's Done, or this part's tick.
    const fromDone = document.activeElement?.classList.contains("instruction-next") ?? false;
    // One part's tick, applied on the host to its latest ticks: another device's ticks are never undone from here.
    void run((s) => mark(s, { tick: { index: i, checked: !checked.has(i) } })).then((updated) => {
      if (!updated) return;
      setTicks((prev) => ticksAfterSave(prev, updated.checked ?? [], updated.checkedAt));
      if (fromDone)
        requestAnimationFrame(() => {
          const el = list.current;
          const next = el?.querySelector<HTMLElement>(".instruction-next") ?? el?.querySelectorAll<HTMLElement>(".tick")[i];
          next?.focus();
        });
    });
  };
  return (
    <>
      <header className="stack" style={{ gap: "var(--space-gap-tight)" }}>
        {/* It opened as the operator's own; only a board without prepared steps says so again. */}
        {!prepared && <span className="row-tight">
          <KindTag step={step} />
          <StepStatus step={step} />
        </span>}
        {!inline && <h2 id="step-title" className="t-title">
          {step.title}
        </h2>}
        {!step.planTask && step.detail && lines.length <= 1 && <Markdown text={step.detail} compact />}
        {step.frees && !step.doneAt && <p className="t-small" style={{ margin: 0 }}>Frees up <strong>{step.frees}</strong></p>}
        <p className="t-small" style={{ margin: 0 }}>
          {prepared ? step.planTask ? "In its plan · " : "" : `Owner: you${step.planTask ? ", in its plan" : ""} · `}
          {step.minutes && (lines.length > 1 || !lines[0]?.minutes || allDone) ? `About ${step.minutes} min · ` : ""}
          {subtotal ? `${subtotal} min for timed parts · ` : ""}
          {allDone ? `All ${lines.length} done.` : `Part ${current + 1} of ${lines.length}`}
          <span className="sr-only">. Your ticks are saved, so you can stop and come back.</span>
        </p>
        <Route stops={lines.map((line, i) => ({ status: checked.has(i) ? "done" : i === current ? "working" : "waiting", title: `Part ${i + 1}` }))} label="Its parts" />
        {step.planTask && <StepEstimateNote step={step} />}
      </header>

      {prepared && step.cameBack && cameBackRecently(step, new Date()) && (
        <p className="t-small row-tight came-back" style={{ margin: 0 }}>
          <BackMark step={step} now={new Date()} />
          <span>{step.cameBack.why}</span>
        </p>
      )}

      {awaited !== null &&
        (waitLonger ? (
          <SentQuestion again who={lines[awaited].message!.to} busy={busy} onCancel={stopWaitLonger} onSent={(on) => void run((s) => mark(s, sentPatch(awaited, on)))} />
        ) : (
          <div className="row">
            <button type="button" ref={noReply} className="btn" onClick={() => setWaitLonger(true)}>
              No reply yet
            </button>
          </div>
        ))}

      {/* Before the parts: on a long step it would sit below them all, out of sight. */}
      {inline ? (
        <details className="record">
          <summary>Another way</summary>
          <AnotherWayOffer step={step} at={current} way={way ?? (canAsk ? "talk" : "needed")} busy={busy} later={null} onNotDoing={notDoing} inline />
        </details>
      ) : way && <AnotherWayOffer step={step} at={current} way={way} busy={busy} later={later} onNotDoing={notDoing} />}

      <ol ref={list} className="instructions" aria-label="Parts">
        {lines.map((line, i) => (
          <Instruction key={i} line={line} index={i} checked={checked.has(i)} current={i === current} last={i === lines.length - 1} busy={busy} onToggle={() => toggle(i)}
            message={prepared && i === current && line.message ? <PreparedMessage key={step.code} code={step.code} index={i} message={line.message} busy={busy} onMark={(patch) => void run((s) => mark(s, patch))} /> : null} />
        ))}
      </ol>

      {step.planTask && !step.doneAt && (
        <details className="record">
          <summary>Plan and time waiting</summary>
          {step.detail && <Markdown text={step.detail} compact />}
          <dl className="plain-facts t-small">
            {waitFacts(step.wait).map(({ term, value }) => (
              <div className="plain-fact" key={term}><dt>{term}</dt><dd>{value}</dd></div>
            ))}
          </dl>
        </details>
      )}

      {error && (
        <p className="t-small" role="alert">
          <StatusGlyph status="failed" size="sm" /> {error.message}
        </p>
      )}

      {prepared && <Reworded step={step} busy={busy} onRestore={() => void run((s) => mark(s, { restoreWording: true }))} />}

      {!inline && !step.doneAt && board && <Preparation step={step} board={board} />}

      {!folded && !step.doneAt && board && <HandledElsewhere step={step} board={board} />}

      {!step.doneAt && <HelpOverTime help={step.help} />}

      {!folded && (inline || !way) && later}

      {ask}

      <footer className="spread">
        {step.doneAt ? (
          <>
            <span className="row-tight">
              <StatusGlyph status="done" size="lg" />
              <span>Done {ago(step.doneAt)}.</span>
            </span>
            <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void run((s) => mark(s, { done: false }))}>
              Not done after all
            </button>
          </>
        ) : (
          <>
            {prepared && !folded && way !== "needed" && !allDone ? (
              <button type="button" className="btn btn-quiet" disabled={busy} onClick={notDoing}>
                Not doing it
              </button>
            ) : allDone ? (
              <span className="t-small">That's every step.</span>
            ) : (
              <span aria-hidden="true" />
            )}
            <button
              type="button"
              className={`btn ${allDone ? "btn-primary btn-large" : ""}`}
              disabled={busy}
              onClick={() =>
                void run((s) => mark(s, { done: true })).then((updated) => {
                  // Close only once it's saved; a failure stays on screen with its reason.
                  // A prepared step stays to say it's done, with Undo.
                  if (updated && !prepared) leaveStep();
                })
              }
            >
              {inline && allDone ? "Done" : prepared ? (allDone ? "Mark done" : "Already done") : shownCode(step.code) ? `Mark ${step.code} done` : "Mark done"}
            </button>
          </>
        )}
      </footer>

      {/* Every way not to do it now, together and out of the way until wanted. */}
      {folded && board && (
        <TapFold title="Not now, or not me">
          <div className="stack">
            {!way && later}
            {!allDone && way !== "needed" && <div className="row"><button type="button" className="btn btn-quiet" disabled={busy} onClick={notDoing}>Not doing it</button></div>}
            <HandledElsewhere step={step} board={board} />
          </div>
        </TapFold>
      )}
    </>
  );
}

/**
 * The operator does this step on their own device. An agent may prepare for it
 * only where the board lists a separate agent step that prepares it: that step
 * opens on its own sheet and launches under its own rails. Otherwise nothing is offered.
 */
function Preparation({ step, board }: { step: BoardStep; board: Board }) {
  const prep = preparationFor(step, board);
  if (!prep) return null;
  return (
    <section className="panel-sunken stack" aria-label="Independent preparation">
      <p className="t-small" style={{ margin: 0 }}>
        You do this one yourself. An agent can get it ready first, as its own step: {prep.title}.
      </p>
      <a className="btn" href={href({ name: "board", step: prep.code })}>
        Open the preparation
      </a>
    </section>
  );
}

function Instruction({
  line,
  index,
  checked,
  current,
  last,
  busy,
  message,
  onToggle
}: {
  line: BoardInstruction;
  index: number;
  checked: boolean;
  current: boolean;
  last: boolean;
  busy: boolean;
  /** The part's prepared message, which takes the place of its "Done" button. */
  message: React.ReactNode;
  onToggle: () => void;
}) {
  // One step at a time: the current one is featured with its own "Done" button; later ones wait, attenuated;
  // Finished parts keep their destination without offering the action again.
  const state = checked ? "done" : current ? "current" : "later";
  // Keep later instructions folded. Their destinations are available on request.
  if (state === "later")
    return (
      <li className="instruction" data-state="later">
        <button type="button" className="tick" role="checkbox" aria-checked={false} disabled={busy} onClick={onToggle} aria-label={`Part ${index + 1}: not done`}>
          <span aria-hidden="true">{index + 1}</span>
        </button>
        {line.link ? (
          <details className="record">
            <summary>Part {index + 1}, later</summary>
            <StepDestination line={line} />
          </details>
        ) : <p className="instruction-text t-small muted">Part {index + 1}, later</p>}
      </li>
    );
  return (
    <li className="instruction" data-state={state} data-checked={checked ? "" : undefined} aria-current={current ? "step" : undefined}>
      <button type="button" className="tick" role="checkbox" aria-checked={checked} disabled={busy} onClick={onToggle} aria-label={`Part ${index + 1}: ${checked ? "done" : "not done"}`}>
        {checked ? (
          <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3 8.5 L6.5 12 L13 4.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          <span aria-hidden="true">{index + 1}</span>
        )}
      </button>
      <div className="instruction-body stack" style={{ gap: "var(--space-gap-tight)" }}>
        <p className="instruction-text">
          {actionText(line)}
          {line.minutes ? <span className="t-small"> (about {line.minutes} min)</span> : null}
        </p>
        {current ? <StepAdvice line={line} /> : <StepDestination line={line} />}
        {!checked && line.materials?.length ? <p className="t-small instruction-materials">You'll need: {line.materials.join(", ")}</p> : null}
        {!checked && line.command && <CopyBlock text={line.command} label={`part ${index + 1} command`} />}
        {!checked && line.check && <p className="t-small">It worked if: {line.check}</p>}
        {!checked && line.undo && <p className="t-small">To undo: {line.undo}</p>}
        {message}
        {current && !message && (
          <button type="button" className="btn btn-primary instruction-next" disabled={busy} onClick={onToggle}>
            {last ? "Done" : "Done, next part"}
            <span className="sr-only">: tick part {index + 1}</span>
          </button>
        )}
      </div>
    </li>
  );
}

/**
 * "I can't do this now" (design/cantDoNow.ts): a safe alternative and an
 * explicit way back, then one park that keeps the blocker, the saved ticks
 * and the parts still to do. Never skipped, abandoned or done.
 */
function CantDoNowPanel(props: { step: BoardStep; board: Board; mark: MarkStep; ticks: readonly number[]; inline?: boolean; disabled?: boolean }) {
  const { step, board } = props;
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  if (!cantDoNow(step, board, new Date(), props.ticks)) return null;
  if (!open)
    return (
      <div className="row">
        <button type="button" ref={button} className="btn btn-quiet" disabled={props.disabled} onClick={() => setOpen(true)}>
          {props.inline ? "Not now" : board.preparedSteps ? "Later" : "I can't do this now"}
        </button>
      </div>
    );
  const close = () => {
    setOpen(false);
    setMore(false);
    if (board.preparedSteps) requestAnimationFrame(() => button.current?.focus());
  };
  if (!board.preparedSteps) return <NotNow {...props} onCancel={close} />;
  return (
    <FocusHere key={more ? "more" : "later"}>
      {more ? <ParkQuestion step={step} board={board} now={new Date()} onDone={close} /> : <NotNow {...props} onCancel={close} onMore={props.inline ? undefined : () => setMore(true)} />}
    </FocusHere>
  );
}

/** Takes focus and comes into view once: the button that opened it is gone. */
function FocusHere({ children }: { children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    void box.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <div ref={box} className="later-open" tabIndex={-1}>
      {children}
    </div>
  );
}

function NotNow({ step, board, mark, ticks, onCancel, onMore, inline, disabled }: { step: BoardStep; board: Board; mark: MarkStep; ticks: readonly number[]; onCancel: () => void; onMore?: () => void; inline?: boolean; disabled?: boolean }) {
  const { run, busy, error } = useWrite();
  const [choice, setChoice] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  // The same reconciled ticks the sheet shows, so the blocked part named here is the one on screen.
  const plan = cantDoNow(step, board, new Date(), ticks);
  if (!plan) return null;
  const picked = plan.returns.find((r) => r.key === choice) ?? null;
  const submit = () => {
    if (!picked) return;
    void run((s) => mark(s, deferralPatch(plan, picked, reason, undefined))).then((saved) => {
      if (saved && !inline) leaveStep();
    });
  };
  return (
    <section className="park-question stack" aria-labelledby={`cant-${step.code}`}>
      <h3 id={`cant-${step.code}`} className="t-heading" style={{ margin: 0 }}>
        Not now{plan.part !== null ? `: part ${plan.part}` : ""}
      </h3>
      <p className="t-small" style={{ margin: 0 }}>{keepsSentence(plan)}</p>
      <p className="t-small" style={{ margin: 0 }}>
        Safe instead:{" "}
        {plan.alternative.kind === "step" ? (
          inline ? plan.alternative.title : <a href={href({ name: "board", step: plan.alternative.code })}>{plan.alternative.title}</a>
        ) : (
          "leave it as it is. Nothing here is half-changed by stopping."
        )}
      </p>
      <div className="park-kinds stack" role="radiogroup" aria-label="When should it come back?">
        <span className="t-label">When should it come back?</span>
        <span className="park-chips">
          {plan.returns.map((r) => (
            <button key={r.key} type="button" role="radio" aria-checked={choice === r.key} className="park-chip" onClick={() => setChoice(r.key)}>
              {r.label}
            </button>
          ))}
        </span>
      </div>
      {onMore && (
        <div className="row">
          <button type="button" className="btn btn-quiet" onClick={onMore}>
            More choices
          </button>
        </div>
      )}
      <label className="park-why">
        <span className="sr-only">What stops you, in a few words (optional)</span>
        <input type="text" maxLength={160} placeholder="What stops you (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="row">
        <button type="button" className={`btn btn-primary grow${board.preparedSteps ? " btn-wrap" : ""}`} disabled={!picked || busy || disabled} onClick={submit}>
          {picked ? `Put it off: ${picked.label.toLowerCase()}` : "Choose when it comes back"}
        </button>
        <button type="button" className="btn btn-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {error && (
        <p className="t-small" role="alert">
          <StatusGlyph status="failed" size="sm" /> {error.message}
        </p>
      )}
    </section>
  );
}

/* ---------- An agent's step ---------- */

function AgentStep({ step, board, people, cards, portfolio, ask, mark, onSaved }: {
  step: BoardStep; board: Board; people: Persona[]; cards: DecisionCard[]; portfolio: Portfolio | null; ask: React.ReactNode;
  mark: MarkStep; onSaved: (step: BoardStep) => void;
}) {
  const { run, busy, error } = useWrite();
  const project = board.projects.find((p) => p.slug === step.project);
  const task = step.task;
  const card = task?.openCardId ? cards.find((c) => c.id === task.openCardId) : undefined;
  const summary = portfolio?.projects.find((p) => p.slug === step.project) ?? null;
  const criteria = step.acceptance?.length ? step.acceptance : [step.detail || step.title];
  const met = boardStepStatus(step).status === "done";
  const last = task?.last ?? null;
  const who = task ? people.find((p) => p.id === task.persona) : undefined;
  return (
    <>
      <header className="row" style={{ alignItems: "flex-start" }}>
        <StepGlyph step={step} size="xl" />
        <div className="grow stack" style={{ gap: "var(--space-gap-tight)" }}>
          <span className="row-tight">
            <KindTag step={step} />
            <StepStatus step={step} />
          </span>
          <h2 id="step-title" className="t-title">
            {step.title}
          </h2>
          {step.detail && <Markdown text={step.detail} compact />}
        </div>
      </header>

      {card && <DecisionCardView key={card.id} card={card} project={summary} ask={false} />}

      <section className="stack" aria-label="Done when">
        <h3 className="t-label" style={{ margin: 0 }}>
          Done when
        </h3>
        <ul className="criteria">
          {criteria.map((line, i) => (
            <li key={i}>
              <StatusGlyph status={met ? "done" : "waiting"} size="md" label={met ? "Met" : "Not yet shown"} />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel-sunken stack" aria-label="Latest">
        <div className="row">
          {task && <Insignia persona={task.persona} size="lg" plate people={people} />}
          <div className="grow stack" style={{ gap: 0 }}>
            <span className="t-label">Latest{who ? ` · ${who.name}` : ""}</span>
            <span>{latestLine(step, board, people)}</span>
          </div>
          {last && (
            <time className="t-label" dateTime={last.startedAt}>
              {ago(last.endedAt ?? last.startedAt)}
            </time>
          )}
        </div>
        {last && last.links.length > 0 && (
          <span className="row-tight" style={{ flexWrap: "wrap" }}>
            {last.links.map((url) => (
              <ExtLink key={url} url={url} className="btn" />
            ))}
          </span>
        )}
        {step.kind === "agent-mac" && !task && <span className="t-small">The worker runs on this Mac, in its own copy of the repo, with the Mac's own tools.</span>}
      </section>

      {(step.live?.prs.length ?? 0) > 0 && <PullRequests step={step} />}

      {project && !project.registered && <SetUpProject slug={project.slug} title={project.title} />}
      {!board.launch.on && (
        <section className="stack" aria-label="Turn launching on">
          <p style={{ margin: 0 }}>Launching is off on this host. Start the app with:</p>
          <CopyBlock text={LAUNCH_COMMAND} />
        </section>
      )}

      {ask}

      <footer className="spread">
        <span className="row-tight">
          {task && project?.registered && (
            <a className="btn btn-quiet" href={href({ name: "project", slug: step.project, tab: "map", sheet: { kind: "task", id: task.id } })}>
              Open the task
            </a>
          )}
          {step.doneAt ? (
            <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void run((s) => mark(s, { done: false }))}>
              Not done after all
            </button>
          ) : (
            task?.status !== "running" && (
              <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void run((s) => mark(s, { done: true }))}>
                Already done
              </button>
            )
          )}
        </span>
        {!card && !step.parked && <StepAction step={step} board={board} large onSaved={onSaved} />}
      </footer>
      {error && (
        <p className="t-small" role="alert">
          <StatusGlyph status="failed" size="sm" /> {error.message}
        </p>
      )}
    </>
  );
}

/** The step's pull requests as the last refresh read them, each with its status and a link. */
function PullRequests({ step }: { step: BoardStep }) {
  const live = step.live!;
  return (
    <section className="stack" aria-labelledby={`prs-${step.code}`}>
      <span className="spread">
        <h3 id={`prs-${step.code}`} className="t-label" style={{ margin: 0 }}>
          Pull requests
        </h3>
        <time className="t-label" dateTime={live.readAt}>
          as of {ago(live.readAt)}
        </time>
      </span>
      <ul className="criteria pr-list">
        {live.prs.map((pr) => {
          const { status, word } = prStatus(pr);
          return (
            <li key={pr.url}>
              <StatusGlyph status={status} size="md" label={word} />
              <span>
                {pr.title ? <>{pr.title}. </> : null}
                <span className="t-small">{prLine(pr)}.</span>
              </span>
              <ExtLink url={pr.url} className="btn btn-quiet" />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * On a deploy step: the project's own site publishes from its Site view, on the operator's press on the exact
 * version, and this step closes by itself once that version is live (server/publishing/projectSite.ts).
 */
function SitePublishLink({ slug }: { slug: string }) {
  const overHttp = useOverHttp();
  const [site, setSite] = useState<ProjectSiteView | null>(null);
  useEffect(() => {
    if (!overHttp) return;
    let live = true;
    httpProjectSite().open(slug).then((v) => live && setSite(v), () => undefined);
    return () => {
      live = false;
    };
  }, [overHttp, slug]);
  const to = href({ name: "project", slug, tab: "site", sheet: null });
  if (!site) return null;
  return (
    <div className="panel stack step-site">
      {site.settings ? (
        <>
          <p className="t-small">If this deploy is the project's site, publish it from its Site: the newest version is already built there, so look at it and press Publish. This step closes by itself once it answers at {new URL(site.settings.address).host}.</p>
          <div className="row"><a className="btn" href={to}>Open the project's Site</a></div>
        </>
      ) : (
        <p className="t-small">Is this deploy the project's website? <a href={to}>Set its site up</a> once, and it publishes from Operator on your press.</p>
      )}
    </div>
  );
}
