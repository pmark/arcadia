import { useEffect, useRef, useState } from "react";
import type { Board, BoardInstruction, BoardStep, Brand, DecisionCard, Persona, Portfolio } from "../contract/operator.ts";
import { useWrite } from "../client/data.tsx";
import { go, href } from "../client/router.ts";
import { boardStepStatus } from "../design/status.ts";
import { prLine, prStatus } from "../design/prs.ts";
import { DecisionCardView } from "../components/DecisionCardView.tsx";
import { ExtLink } from "../components/ExtLink.tsx";
import { Insignia } from "../components/Insignia.tsx";
import { Mark } from "../components/Mark.tsx";
import { Route } from "../components/Route.tsx";
import { Scope } from "../components/Scope.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { CopyBlock } from "../components/CopyBlock.tsx";
import { Failed } from "../components/Reading.tsx";
import { KindTag, LAUNCH_COMMAND, StepAction, StepGlyph, StepStatus, ago, latestLine, remembered } from "./Focus.tsx";
import { ticksFromBoard, ticksFromSave, toggled, type Ticks } from "./ticks.ts";
import { InlineAsk } from "../components/InlineAsk.tsx";
import { aboutLabel } from "../client/ask.ts";
import { Markdown } from "../components/Markdown.tsx";

/**
 * One board step, opened over the board in the Overlay layer. The
 * operator's own steps read as a calm, numbered instruction set, one step
 * in focus at a time; an agent's step shows what done means, its latest
 * news, its card if it has one, and Launch.
 */
export function StepSheet({
  code,
  board,
  brand,
  people,
  cards,
  portfolio
}: {
  code: string;
  board: Board;
  brand: Brand | null;
  people: Persona[];
  cards: DecisionCard[];
  portfolio: Portfolio | null;
}) {
  const step = board.steps.find((s) => s.code === code);
  // Closing returns to the board as it was, with whatever the operator had on the stage.
  const close = () => go({ name: "board", step: null, focus: remembered.focus });
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => opener?.focus?.();
  }, [code]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return closeRef.current();
      // A modal keeps Tab inside itself: wrap from the last control to the first and back.
      if (e.key !== "Tab" || !ref.current) return;
      const items = [...ref.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled]), textarea, input, [tabindex]:not([tabindex='-1'])")];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === ref.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      } else if (!ref.current.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const project = step ? board.projects.find((p) => p.slug === step.project) : undefined;
  return (
    <>
      <div className="scrim" onClick={close} aria-hidden="true" />
      <Scope kind="project" brand={brand}>
        <div className="sheet sheet-wide stack-group" role="dialog" aria-modal="true" aria-labelledby="step-title" tabIndex={-1} ref={ref}>
          <div className="spread">
            <span className="row-tight">
              <Mark brand={brand} size="md" fallback={project?.title ?? code} />
              <span className="t-label">
                {project?.title ?? ""} · {code}
              </span>
            </span>
            <button type="button" className="btn btn-quiet" onClick={close} aria-label="Close">
              <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3.5 3.5 L12.5 12.5 M12.5 3.5 L3.5 12.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          {!step ? (
            <Failed error={new Error(`${code} isn't on the board any more.`)} />
          ) : step.kind === "you" ? (
            <Instructions key={step.code} step={step} ask={<StepAsk step={step} board={board} people={people} portfolio={portfolio} />} />
          ) : (
            <AgentStep step={step} board={board} people={people} cards={cards} portfolio={portfolio} ask={<StepAsk step={step} board={board} people={people} portfolio={portfolio} />} />
          )}
        </div>
      </Scope>
    </>
  );
}

/** "Ask about this" for a step: its Project's coordinator gets the step, the line in focus and any screenshot. */
function StepAsk({ step, board, people, portfolio }: { step: BoardStep; board: Board; people: Persona[]; portfolio: Portfolio | null }) {
  const summary = portfolio?.projects.find((p) => p.slug === step.project);
  const title = summary?.title ?? board.projects.find((p) => p.slug === step.project)?.title ?? step.project;
  const ticked = new Set(step.checked ?? []);
  const at = step.kind === "you" ? (step.instructions ?? []).findIndex((_, i) => !ticked.has(i)) : -1;
  const about = { kind: "step" as const, code: step.code, ...(at >= 0 ? { at } : {}) };
  const name = people.find((p) => p.id === "rowan")?.name ?? "Rowan";
  return <InlineAsk key={step.code} slug={step.project} projectTitle={title} registered={!!summary} about={about} label={aboutLabel(about, { step })} name={name} people={people} />;
}

/* ---------- The operator's own step: the instruction view ---------- */

function Instructions({ step, ask }: { step: BoardStep; ask: React.ReactNode }) {
  const { run, busy, error } = useWrite();
  const lines = step.instructions ?? [];
  // Ticks follow the board until this sheet saves; then its own saved answer stays in charge (see ticks.ts).
  const serverTicks = JSON.stringify(step.checked ?? []);
  const [ticks, setTicks] = useState<Ticks>(() => ticksFromBoard(null, step.checked ?? []));
  useEffect(() => setTicks((prev) => ticksFromBoard(prev, JSON.parse(serverTicks) as number[])), [serverTicks]);
  const checked = new Set(ticks.ticks);
  const current = lines.findIndex((_, i) => !checked.has(i));
  const allDone = current === -1;
  const list = useRef<HTMLOListElement>(null);
  const toggle = (i: number) => {
    // The pressed "Done" goes away with its part: keep focus on the next part's Done, or this part's tick.
    const fromDone = document.activeElement?.classList.contains("instruction-next") ?? false;
    void run((s) => s.markStep(step.code, { checked: toggled(ticks.ticks, i) })).then((updated) => {
      if (!updated) return;
      setTicks(ticksFromSave(updated.checked ?? []));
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
        <span className="row-tight">
          <KindTag step={step} />
          <StepStatus step={step} />
        </span>
        <h2 id="step-title" className="t-title">
          {step.title}
        </h2>
        {step.detail && lines.length <= 1 && <Markdown text={step.detail} compact />}
        <p className="t-small" style={{ margin: 0 }}>
          {step.minutes ? `About ${step.minutes} min · ` : ""}
          {allDone ? `All ${lines.length} done.` : `Part ${current + 1} of ${lines.length}`}
          <span className="sr-only">. Your ticks are saved, so you can stop and come back.</span>
        </p>
        <Route stops={lines.map((line, i) => ({ status: checked.has(i) ? "done" : i === current ? "working" : "waiting", title: `Part ${i + 1}` }))} label="Its parts" />
      </header>

      <ReadAloud step={step} index={current} />

      <ol ref={list} className="instructions" aria-label="Parts">
        {lines.map((line, i) => (
          <Instruction key={i} line={line} index={i} checked={checked.has(i)} current={i === current} last={i === lines.length - 1} busy={busy} onToggle={() => toggle(i)} />
        ))}
      </ol>

      {error && (
        <p className="t-small" role="alert">
          <StatusGlyph status="failed" size="sm" /> {error.message}
        </p>
      )}

      {ask}

      <footer className="spread">
        {step.doneAt ? (
          <>
            <span className="row-tight">
              <StatusGlyph status="done" size="lg" />
              <span>Done {ago(step.doneAt)}.</span>
            </span>
            <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void run((s) => s.markStep(step.code, { done: false }))}>
              Not done after all
            </button>
          </>
        ) : (
          <>
            {allDone ? <span className="t-small">That's every step.</span> : <span aria-hidden="true" />}
            <button
              type="button"
              className={`btn ${allDone ? "btn-primary btn-large" : ""}`}
              disabled={busy}
              onClick={() =>
                void run((s) => s.markStep(step.code, { done: true })).then((updated) => {
                  // Close only once it's saved; a failure stays on screen with its reason.
                  if (updated) go({ name: "board", step: null });
                })
              }
            >
              Mark {step.code} done
            </button>
          </>
        )}
      </footer>
    </>
  );
}

function Instruction({
  line,
  index,
  checked,
  current,
  last,
  busy,
  onToggle
}: {
  line: BoardInstruction;
  index: number;
  checked: boolean;
  current: boolean;
  last: boolean;
  busy: boolean;
  onToggle: () => void;
}) {
  const host = line.link ? safeHost(line.link) : null;
  // One step at a time: the current one is featured with its own "Done" button; later ones wait, attenuated;
  // finished ones fold to a ticked line (their copy and link stay one tap away on the tick).
  const state = checked ? "done" : current ? "current" : "later";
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
        <p className="instruction-text">{line.text}</p>
        {!checked && line.command && <CopyBlock text={line.command} label={`part ${index + 1} command`} />}
        {!checked && line.link && host && (
          <a className="btn instruction-link" href={line.link} target="_blank" rel="noreferrer">
            Open {host}
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        )}
        {current && (
          <button type="button" className="btn btn-primary instruction-next" disabled={busy} onClick={onToggle}>
            {last ? "Done" : "Done, next part"}
            <span className="sr-only">: tick part {index + 1}</span>
          </button>
        )}
      </div>
    </li>
  );
}

function safeHost(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.host : null;
  } catch {
    return null;
  }
}

/** Reads the step in focus out loud (the browser's own voice), so eyes can stay on the task. */
function ReadAloud({ step, index }: { step: BoardStep; index: number }) {
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => () => window.speechSynthesis?.cancel(), []);
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return null;
  const lines = step.instructions ?? [];
  const line = index >= 0 ? lines[index] : undefined;
  const words = line
    ? `Part ${index + 1} of ${lines.length}. ${line.text}${line.command ? ` The text to copy is: ${line.command}` : ""}`
    : `${step.title}. Every part is ticked. Mark it done when you're happy.`;
  const toggle = () => {
    const synth = window.speechSynthesis;
    if (speaking) {
      synth.cancel();
      setSpeaking(false);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(words);
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    synth.cancel();
    synth.speak(utterance);
    setSpeaking(true);
  };
  return (
    <div className="row">
      <button type="button" className="btn" aria-pressed={speaking} onClick={toggle}>
        <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 6 H5 L9 2.5 V13.5 L5 10 H2 Z" fill="currentColor" />
          {!speaking && <path d="M11 5.5 Q13 8 11 10.5 M12.5 3.5 Q16 8 12.5 12.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />}
          {speaking && <path d="M11.5 5.5 L15 10.5 M15 5.5 L11.5 10.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />}
        </svg>
        {speaking ? "Stop reading" : index >= 0 ? `Read part ${index + 1} aloud` : "Read aloud"}
      </button>
    </div>
  );
}

/* ---------- An agent's step ---------- */

function AgentStep({ step, board, people, cards, portfolio, ask }: { step: BoardStep; board: Board; people: Persona[]; cards: DecisionCard[]; portfolio: Portfolio | null; ask: React.ReactNode }) {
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

      {project && !project.registered && (
        <section className="stack" aria-label="Register the project">
          <p style={{ margin: 0 }}>
            {project.title} isn't registered with the loop yet. Register it once on the Mac, with the folder of its repo:
          </p>
          <CopyBlock text={`pnpm arcadia loop register ${project.slug} <repo folder> --title "${project.title}"`} />
        </section>
      )}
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
            <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void run((s) => s.markStep(step.code, { done: false }))}>
              Not done after all
            </button>
          ) : (
            task?.status !== "running" && (
              <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void run((s) => s.markStep(step.code, { done: true }))}>
                Already done
              </button>
            )
          )}
        </span>
        {!card && <StepAction step={step} board={board} large />}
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
