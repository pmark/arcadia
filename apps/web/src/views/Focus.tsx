import type { ReactNode } from "react";
import type { Board, BoardProject, BoardStep, Brand, DecisionCard, Persona } from "../contract/operator.ts";
import { useRead, useWrite } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { boardStepStatus, isStepDone } from "../design/status.ts";
import { stepPrSentence } from "../design/prs.ts";
import { Mark } from "../components/Mark.tsx";
import { Scope } from "../components/Scope.tsx";
import { StatusGlyph, StatusPair } from "../components/StatusGlyph.tsx";
import { Reading, Failed, Stale } from "../components/Reading.tsx";
import { ExtLink } from "../components/ExtLink.tsx";
import { Route } from "../components/Route.tsx";
import { CopyBlock } from "../components/CopyBlock.tsx";
import { NeedsYou } from "./Portfolio.tsx";
import { DecisionCardView } from "../components/DecisionCardView.tsx";
import { StepSheet } from "./StepSheet.tsx";
import { LoopSwitch } from "../components/LoopSwitch.tsx";

/** The command that turns launching on, shown where launching is off. */
export const LAUNCH_COMMAND = "ARCADIA_OPERATOR_APP=1 ARCADIA_BOARD_LAUNCH=1 pnpm arcadia loop serve";

/**
 * The Focus Board: everything on the operator's plate, one obvious next
 * step first, then each project's steps in order. Agent steps launch with
 * one press; the operator's own steps open as step-by-step instructions.
 */
export function Focus({ step }: { step: string | null }) {
  const board = useRead("board", (s) => s.board());
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const people = useRead("personas", (s) => s.personas());

  if (!board.data) return board.state === "error" ? <Failed error={board.error} /> : <Reading what="the Focus Board" />;
  const b = board.data;
  const brandOf = (slug: string): Brand | null => portfolio.data?.projects.find((p) => p.slug === slug)?.brand ?? null;
  const allOpen = (cards.data ?? []).filter((c) => c.kind === "needs-you" || c.kind === "failed");
  const live = b.steps.filter((s) => !isStepDone(s));
  // The hero is something the operator can act on: a card first, then the first step that isn't just running.
  const next = live.find((s) => s.task?.status === "needs-you") ?? live.find((s) => s.task?.status !== "running") ?? null;
  const yours = live.filter((s) => s.kind === "you").length;
  const working = live.filter((s) => s.task?.status === "running").length;
  // The hero's own card is answered in the hero, so it isn't shown twice.
  const heroCard = next?.task?.openCardId ? (cards.data ?? []).find((c) => c.id === next.task?.openCardId) : undefined;
  const open = allOpen.filter((c) => c.id !== heroCard?.id);

  return (
    <div className="stack-group focus">
      <Stale read={board} />
      <Stale read={cards} />
      <Stale read={portfolio} />
      {cards.state === "error" && !cards.data && <Failed error={new Error(`Cards waiting for you couldn't be read: ${cards.error.message}`)} />}
      {portfolio.state === "error" && !portfolio.data && <Failed error={new Error(`Projects couldn't be read, so cards waiting for you can't be shown: ${portfolio.error.message}`)} />}
      {(cards.state === "reading" && !cards.data) || (portfolio.state === "reading" && !portfolio.data) ? <Reading what="cards waiting for you" /> : null}
      <header className="panel row" style={{ paddingBlock: "var(--space-gap-related)", flexWrap: "wrap" }}>
        <h1 className="t-title">
          <span className="t-accent">Focus</span>
        </h1>
        <p className="t-small grow" style={{ margin: 0 }}>
          {b.steps.length === 0
            ? "Nothing is on the board yet."
            : `${live.length} open ${live.length === 1 ? "step" : "steps"}: ${yours} yours, ${working} ${working === 1 ? "agent" : "agents"} working.`}
        </p>
        <AsOf board={b} />
      </header>

      <LoopSwitch />

      {b.killed && (
        <div className="panel row" role="status">
          <StatusGlyph status="blocked" size="lg" />
          <p className="grow" style={{ margin: 0 }}>
            The loop's OFF switch is set, so nothing launches. Turning the loop on above clears it, or run the command beside this.
          </p>
          <CopyBlock text="pnpm arcadia loop on" />
        </div>
      )}
      {!b.launch.on && b.steps.some((s) => s.kind !== "you") && (
        <div className="panel stack" role="status">
          <div className="row">
            <StatusGlyph status="idle" size="lg" />
            <p className="grow" style={{ margin: 0 }}>
              Launching is off here, so agent steps show their status but can't start. To turn it on, stop the app and start it with:
            </p>
          </div>
          <CopyBlock text={LAUNCH_COMMAND} />
        </div>
      )}

      {b.steps.length === 0 ? <EmptyBoard /> : next && <NextUp step={next} board={b} brand={brandOf(next.project)} people={people.data ?? []} card={heroCard} />}

      {open.length > 0 && portfolio.data && <NeedsYou cards={open} portfolio={portfolio.data} />}

      {b.projects.map((project) => (
        <ProjectSection key={project.slug} project={project} board={b} brand={brandOf(project.slug)} people={people.data ?? []} />
      ))}

      {step && <StepSheet code={step} board={b} brand={brandOf(b.steps.find((s) => s.code === step)?.project ?? "")} people={people.data ?? []} cards={cards.data ?? []} portfolio={portfolio.data ?? null} />}
    </div>
  );
}

function clock(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
}

/** When the board's status was last read, and a Refresh button where this host refreshes. */
function AsOf({ board }: { board: Board }) {
  const { run, busy, error } = useWrite();
  const read = board.refreshedAt;
  const every = board.refresh.everyMinutes;
  return (
    <div className="stack" style={{ gap: "var(--space-gap-tight)", alignItems: "flex-end" }}>
      <span className="row-tight">
        <span className="t-small" role="status" aria-live="polite">
          {busy ? (
            "Reading GitHub…"
          ) : read ? (
            <>
              Status as of <time dateTime={read} title={clock(read)}>{ago(read)}</time>
              {board.refresh.on && every ? `, checked every ${every} min` : ""}.
            </>
          ) : board.asOf ? (
            <>Status as of {clock(board.asOf)}, read by hand.</>
          ) : null}
        </span>
        {board.refresh.on && (
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void run((s) => s.refreshBoard())}>
            Refresh
          </button>
        )}
      </span>
      {error ? (
        <p className="t-small" role="alert" style={{ margin: 0 }}>
          <StatusGlyph status="failed" size="sm" /> {error.message}
        </p>
      ) : board.refreshError ? (
        <p className="t-small" style={{ margin: 0 }}>
          <StatusGlyph status="failed" size="sm" /> The last refresh couldn't read GitHub: {board.refreshError}
        </p>
      ) : null}
    </div>
  );
}

function EmptyBoard() {
  return (
    <section className="panel stack">
      <h2 className="t-heading">Load your board</h2>
      <p style={{ margin: 0 }}>A board is one JSON file listing each project's next steps. Load it on the Mac, then reload this page:</p>
      <CopyBlock text="pnpm arcadia loop board import ~/focus-board.json" />
    </section>
  );
}

function NextUp({ step, board, brand, people, card }: { step: BoardStep; board: Board; brand: Brand | null; people: Persona[]; card?: DecisionCard }) {
  const project = board.projects.find((p) => p.slug === step.project);
  return (
    <Scope kind="project" brand={brand}>
      <section className="panel next-up stack" aria-labelledby="next-up-title">
        <div className="row">
          <span className="t-label grow">Do this next</span>
          <Mark brand={brand} size="md" fallback={project?.title ?? step.project} />
          <span className="t-label">{project?.title}</span>
        </div>
        <div className="row" style={{ alignItems: "flex-start" }}>
          <StepGlyph step={step} size="xl" />
          <div className="grow stack" style={{ gap: "var(--space-gap-tight)" }}>
            <h2 id="next-up-title" className="t-title">
              {step.title}
            </h2>
            {/* With a card open, the card is the whole story: the step's own words and the worker's summary would only repeat it. */}
            {step.detail && !card && <p style={{ margin: 0 }}>{step.detail}</p>}
            <span className="row-tight" style={{ flexWrap: "wrap" }}>
              <span className="t-label step-code">{step.code}</span>
              <KindTag step={step} />
              <span className="t-small">{card ? "Waiting for your answer." : latestLine(step, board, people)}</span>
            </span>
          </div>
        </div>
        {card ? (
          <DecisionCardView key={card.id} card={card} />
        ) : (
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <StepAction step={step} board={board} large />
          </div>
        )}
      </section>
    </Scope>
  );
}

function ProjectSection({ project, board, brand, people }: { project: BoardProject; board: Board; brand: Brand | null; people: Persona[] }) {
  const steps = board.steps.filter((s) => s.project === project.slug);
  const groups = [...new Set(steps.map((s) => s.group))];
  const id = `board-${project.slug}`;
  return (
    <Scope kind="project" brand={brand}>
      <section className="panel stack board-project" aria-labelledby={id}>
        <div className="row">
          <Mark brand={brand} size="xl" fallback={project.title} />
          <div className="grow stack" style={{ gap: 0 }}>
            <h2 id={id} className="t-heading">
              {project.title}
            </h2>
            {project.goal && <span className="t-small">{project.goal}</span>}
          </div>
          {project.registered && (
            <a className="btn btn-quiet" href={href({ name: "project", slug: project.slug, tab: "map", sheet: null })}>
              Open project
            </a>
          )}
        </div>
        <Route stops={steps.map((s) => ({ status: isStepDone(s) ? "done" : boardStepStatus(s).status, title: `${s.code} ${s.title}` }))} label={project.title} />
        {project.stand.length > 0 && (
          <details className="stand">
            <summary className="t-small">Where it stands{board.asOf ? `, written ${clock(board.asOf)}` : ""}</summary>
            <ul className="t-small">
              {project.stand.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </details>
        )}
        {groups.map((group) => (
          <div key={group} className="stack" style={{ gap: "var(--space-gap-tight)" }}>
            <h3 className="t-label" style={{ margin: 0 }}>
              {group}
            </h3>
            <ol className="steps">
              {steps
                .filter((s) => s.group === group)
                .map((s) => (
                  <StepRow key={s.code} step={s} board={board} people={people} />
                ))}
            </ol>
          </div>
        ))}
      </section>
    </Scope>
  );
}

function StepRow({ step, board, people }: { step: BoardStep; board: Board; people: Persona[] }) {
  const done = isStepDone(step);
  return (
    <li className="step-row" data-done={done ? "" : undefined}>
      <StepGlyph step={step} size="lg" />
      <a className="step-main" href={href({ name: "board", step: step.code })}>
        <span className="row-tight">
          <span className="t-label step-code">{step.code}</span>
          <KindTag step={step} />
        </span>
        <span className="step-title">{step.title}</span>
        <span className="t-small">{latestLine(step, board, people)}</span>
      </a>
      <StepAction step={step} board={board} />
    </li>
  );
}

export function StepGlyph({ step, size }: { step: BoardStep; size: "md" | "lg" | "xl" }) {
  const { status, word } = boardStepStatus(step);
  return <StatusGlyph status={status} size={size} label={word} />;
}

export function StepStatus({ step }: { step: BoardStep }) {
  const { status, word } = boardStepStatus(step);
  return <StatusPair status={status} size="sm" word={word} />;
}

const KIND_WORD: Record<BoardStep["kind"], string> = { agent: "Agent", "agent-mac": "Agent · Mac", you: "You" };

export function KindTag({ step }: { step: BoardStep }) {
  return (
    <span className="kind-tag" data-kind={step.kind} title={step.kind === "agent-mac" ? "An agent runs it on your Mac, with the Mac's own tools" : undefined}>
      {KIND_WORD[step.kind]}
    </span>
  );
}

/** Can the Launch button start this step now, as far as the app can tell? The loop has the last word. */
export function launchable(step: BoardStep): boolean {
  if (step.kind === "you" || step.doneAt) return false;
  const status = step.task?.status;
  return status === undefined || status === "ready" || status === "failed" || status === "skipped";
}

export function StepAction({ step, board, large = false }: { step: BoardStep; board: Board; large?: boolean }) {
  const { run, busy, error } = useWrite();
  const project = board.projects.find((p) => p.slug === step.project);
  const open = href({ name: "board", step: step.code });
  // One accent button on screen at a time: the hero's. Row actions stay neutral.
  const size = large ? " btn-primary btn-large" : "";
  let action: ReactNode = null;
  if (step.kind === "you") {
    if (!step.doneAt) {
      action = (
        <a className={`btn${size}`} href={open}>
          {(step.checked?.length ?? 0) > 0 ? "Continue" : large ? "Show me the steps" : "Steps"}
        </a>
      );
    }
  } else if (launchable(step)) {
    const why = !board.launch.on ? (board.launch.reason ?? "Launching is off.") : board.killed ? "The loop's OFF switch is set." : project && !project.registered ? `${project.title} isn't registered with the loop yet.` : null;
    action = (
      <button
        type="button"
        className={`btn${size}`}
        disabled={busy || why !== null}
        title={why ?? undefined}
        aria-describedby={why ? `why-${step.code}` : undefined}
        onClick={() => void run((s) => s.launchStep(step.code))}
      >
        {busy ? "Launching…" : step.task && step.task.attempts > 0 ? "Launch again" : "Launch"}
        {why && (
          <span id={`why-${step.code}`} className="sr-only">
            {why}
          </span>
        )}
      </button>
    );
  } else if (step.task?.status === "needs-you") {
    action = (
      <a className={`btn btn-answer${large ? " btn-large" : ""}`} href={open}>
        Answer
      </a>
    );
  } else if (step.task?.status === "done" && step.task.pendingMerges[0]) {
    action = <ExtLink url={step.task.pendingMerges[0]} className={`btn${large ? " btn-large" : ""}`} />;
  }
  return (
    <div className="step-action stack" style={{ gap: "var(--space-gap-tight)", alignItems: "flex-end" }}>
      {action}
      {error && (
        <p className="t-small step-error" role="alert">
          <StatusGlyph status="failed" size="sm" /> {error.message}
        </p>
      )}
    </div>
  );
}

/** The one line under a step: its latest news, in plain words. */
export function latestLine(step: BoardStep, board: Board, people: Persona[]): string {
  if (step.kind === "you") {
    const total = step.instructions?.length ?? 0;
    const ticked = step.checked?.length ?? 0;
    if (step.doneAt) return `Done ${ago(step.doneAt)}.`;
    const time = step.minutes ? `About ${step.minutes} min. ` : "";
    return ticked > 0 ? `${time}${ticked} of ${total} done.` : `${time}${total} ${total === 1 ? "step" : "steps"}.`;
  }
  if (step.doneAt) {
    if (step.doneBy === "merged") {
      const merged = (step.live?.prs ?? []).filter((pr) => pr.state === "merged").map((pr) => `#${pr.number}`);
      return `Done: ${merged.length > 0 ? merged.join(", ") : "its pull request"} merged ${ago(step.doneAt)}.`;
    }
    return `Marked done ${ago(step.doneAt)}.`;
  }
  const task = step.task;
  const prs = stepPrSentence(step);
  const busy = task?.status === "running" || task?.status === "needs-you" || task?.status === "failed" || (task?.status === "done" && task.pendingMerges.length === 0);
  if (prs && !busy) return prs;
  if (!task) {
    const project = board.projects.find((p) => p.slug === step.project);
    if (project && !project.registered) return "Register this project with the loop to launch it.";
    return step.kind === "agent-mac" ? "Runs on your Mac when you launch it." : "Ready when you are.";
  }
  const name = people.find((p) => p.id === task.persona)?.name ?? task.persona;
  if (task.status === "running") return `${name} started ${task.last ? ago(task.last.startedAt) : "just now"}.`;
  if (task.status === "ready") return task.last?.summary ? `Last try: ${task.last.summary}` : "Ready when you are.";
  if (task.status === "done" && task.pendingMerges.length > 0) return `${task.last?.summary ?? "Done."} Waiting for you to merge.`;
  return task.last?.summary ?? `${name}: ${task.status}.`;
}

const RELATIVE = typeof Intl !== "undefined" && "RelativeTimeFormat" in Intl ? new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }) : null;

export function ago(iso: string, now: number = Date.now()): string {
  const minutes = Math.round((Date.parse(iso) - now) / 60_000);
  if (!RELATIVE || Number.isNaN(minutes)) return new Date(iso).toLocaleString();
  if (Math.abs(minutes) < 1) return "just now";
  if (Math.abs(minutes) < 60) return RELATIVE.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return RELATIVE.format(hours, "hour");
  return RELATIVE.format(Math.round(hours / 24), "day");
}
