import { generatedCode, withoutCode } from "../design/titles.ts";
import { ActiveWork } from "../components/ActiveWork.tsx";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { SettingsFix } from "../components/SettingsFix.tsx";
import { OperatorError, type Board, type BoardProject, type BoardStep, type Brand, type DecisionCard, type Digest, type DigestRow, type FocusView, type OperatorSource, type Persona, type Portfolio as PortfolioT, type RankedWork, type YourStep } from "../contract/operator.ts";
import { AsideNotices } from "../components/SetAside.tsx";
import { notifyWrote, useOverHttp, useRead, useRefreshEvery, useSourceWithRefresh, useWrite } from "../client/data.tsx";
import { hostRefused, launchBaseline, launchProgress, mayAskAgain, mayRequestLaunch, newRequestKey, pendingLaunch, sameStep, setLaunchRefusal, settlePendingLaunch, setPendingLaunch, useLaunchRefusal, usePendingLaunch, type LaunchProgress, type PendingLaunch } from "../client/launchProgress.ts";
import { useAnnouncer } from "../client/announcer.tsx";
import { DIGEST_ROWS, digestRows, digestSentence, sinceClock } from "../design/digest.ts";
import { go, href, parse, type BoardFocus } from "../client/router.ts";
import { boardStepStatus, failedForYou, isStepDone } from "../design/status.ts";
import { notYoursLine } from "../../../../src/loop/notYours.ts";
import { stepPrSentence } from "../design/prs.ts";
import { queueLine } from "../design/plans.ts";
import { inWorkOrder, needsYouCount, needsYouNow, portfolioSteps, stepsNeedingYou } from "../design/attention.ts";
import { workingNow } from "../design/activeTasks.ts";
import { focusOrder as advisedOrder } from "../design/focusAdvice.ts";
import { Mark } from "../components/Mark.tsx";
import { Scope } from "../components/Scope.tsx";
import { StatusGlyph, StatusPair } from "../components/StatusGlyph.tsx";
import { Reading, Failed, Stale } from "../components/Reading.tsx";
import { ExtLink } from "../components/ExtLink.tsx";
import { Route } from "../components/Route.tsx";
import { CopyBlock } from "../components/CopyBlock.tsx";
import { DecisionCardView } from "../components/DecisionCardView.tsx";
import { StepSheet } from "./StepSheet.tsx";
import { actionText, StepAdvice, StepEstimateNote } from "../components/StepAdvice.tsx";
import { instructionMinutes } from "../../../../src/loop/instructions.ts";
import { OpenStepRecord } from "./WorkingRecord.tsx";
import { LoopSwitch } from "../components/LoopSwitch.tsx";
import { Markdown } from "../components/Markdown.tsx";
import { Clamp } from "../components/Clamp.tsx";
import { useVoice } from "../voice/VoiceProvider.tsx";
import { GovernedActivations } from "./GovernedActivations.tsx";
import { BackMark, Shelf, withoutParked } from "../components/BackBurner.tsx";
import { PassingIdea, PassingIdeasOnShelf } from "../components/PassingIdea.tsx";
import { catchUpProject } from "../client/catchUp.ts";
import { heldRequestsLine, priorityHref, priorityRequests, PRIORITY_STALE, PRIORITY_UNAVAILABLE, ROTATION_UNAVAILABLE, useWorkPriority } from "../components/WorkPriority.tsx";
import { SharedNext } from "../components/SharedNext.tsx";
import { useStepSelection } from "../client/stepSelection.ts";
import { markLooked } from "../client/zen.ts";
import { coordinatorName, withNames } from "../contract/personaNames.ts";
import { FocusPeriod } from "./FocusPeriod.tsx";
import { ProtectFocusButton } from "../components/ProtectFocusButton.tsx";
import { WalkAway } from "./WalkAway.tsx";
import { DailyGoalPanel } from "./DailyGoal.tsx";
import { plainTitle } from "./one.ts";
import { DayFitPanel } from "./DayFit.tsx";
import { BackAsYouAsked } from "./SideWork.tsx";
import { CreativeBlock } from "./CreativeBlock.tsx";
import type { DailyGoal } from "../../../../src/loop/dailyGoal.ts";
import type { FitEnergy } from "../../../../src/loop/dayFit.ts";

/** The command that turns launching on, shown where launching is off. */
export const LAUNCH_COMMAND = "ARCADIA_OPERATOR_APP=1 ARCADIA_BOARD_LAUNCH=1 pnpm arcadia loop serve";

/**
 * The Focus Board, built for one focus (Iris's design, 2026-12-11): a stage
 * at the top holds the one expanded thing, the board's own pick unless the
 * operator chose another. Everything below is an index of one-line rows:
 * cards waiting, then each project folded to a single line. Choosing a row
 * puts it on the stage; nothing in the index ever expands in place.
 */
export function Focus({ step, focus = null, goal = null, reservation }: { step: string | null; focus?: BoardFocus | null; goal?: DailyGoal | null; reservation?: FocusView }) {
  const overHttp = useOverHttp();
  const board = useRead("board", (s) => s.board());
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const people = useRead("personas", (s) => s.personas());
  const digest = useRead("digest", (s) => (s.digest ? s.digest() : Promise.resolve(null)));
  const priority = useWorkPriority();
  const [periodStep, setPeriodStep] = useState<BoardStep | null>(null);
  const [walkStep, setWalkStep] = useState<BoardStep | null>(null);
  const [available, setAvailable] = useState<number | null>(null);
  const [energyChoice, setEnergyChoice] = useState<{ day: string | undefined; value: FitEnergy | null }>();
  const [ideasKept, setIdeasKept] = useState(0);
  const calmSaid = useRef(false);
  const { refresh } = useSourceWithRefresh();

  // With a step's sheet open, the stage behind it keeps what it showed before; closing returns there.
  if (step === null) remembered.focus = focus;
  const chosen = step === null ? focus : remembered.focus;

  const currentPriority = priority.state === "ready" ? priority.data : null;
  const { eligible, held } = priorityRequests(cards.data ?? [], currentPriority);
  const allOpen = priority.state === "reading" ? [] : eligible;
  const heldLine = heldRequestsLine(held.length);
  // A host that reports project status gets the shared panel (components/SharedNext.tsx). An older host's order keeps the
  // base recommendation. A failed refresh on the new host keeps the panel's own stale notice and clears every suggestion until a fresh read.
  const shared = !!priority.data?.statuses;
  const sharedStale = shared && priority.state === "error";
  const priorityNotice = priority.state === "reading" || currentPriority || (sharedStale && !chosen) ? "" : priority.data ? PRIORITY_STALE : PRIORITY_UNAVAILABLE;
  const samples = new URLSearchParams(window.location.search).get("source") === "fixtures";
  const day = goal?.day;
  const dayFit = useRead(`day-fit:${day ?? ""}`, (s) => day && !samples && s.dayFit ? s.dayFit() : Promise.resolve(null));
  const energy = energyChoice && energyChoice.day === day ? energyChoice.value : dayFit.data?.shortened?.energy ?? null;
  const setEnergy = (value: FitEnergy | null) => setEnergyChoice({ day, value });
  const exit = samples && <a className="btn" href={window.location.pathname}>Exit sample projects</a>;
  if (!board.data) {
    if (board.state !== "error") return <Reading what="the Focus Board" card="wide" />;
    const selected = chosen?.kind === "card" ? allOpen.find((c) => c.id === chosen.id) : allOpen[0];
    const remaining = allOpen.filter((c) => c !== selected);
    return (
      <div className="stack-group focus">
        {exit}
      <GovernedActivations />
        <section className="panel stack">
          <h1 className="t-heading">Focus Board couldn't load</h1>
          <Failed error={board.error} />
          <div className="row">
            <button className="btn" onClick={refresh}>Retry</button>
            <a className="btn" href={href({ name: "portfolio" })}>Projects</a>
          </div>
        </section>
        {cards.state === "error" && <Failed error={new Error("Requests couldn't refresh. " + cards.error.message)} />}
        {heldLine && <p className="panel t-small">{heldLine}</p>}
        {priorityNotice && <p className="panel t-small">{priorityNotice}</p>}
        {selected && <section className="panel next-up"><DecisionCardView key={selected.id} card={selected} /></section>}
        {remaining.length > 0 && <WaitingCards cards={remaining} portfolio={portfolio.data ?? null} />}
      </div>
    );
  }
  // Parked steps live on the shelf alone: the stage, the counts, the routes and "n" never see them (docs/design/back-burner).
  const full = board.data;
  const b = withoutParked(full);
  const brandOf = (slug: string): Brand | null => portfolio.data?.projects.find((p) => p.slug === slug)?.brand ?? null;
  const ranked = currentPriority?.ranked;
  const focusRanked = currentPriority && shared ? advisedOrder(currentPriority, available, energy)?.ranked ?? ranked : ranked;
  const recommended = focusRanked?.[0];
  const pick = priority.state !== "reading" && !currentPriority ? boardPick(b) : null;
  // The one number (design/attention.ts), as the Focus badge counts it: every open card and every plan stopped at the operator.
  const allCards = cards.data ?? [];
  const yourSteps = portfolioSteps(portfolio.data);
  const needsYou = needsYouCount(allCards, yourSteps);
  const stopped = inWorkOrder(stepsNeedingYou(allCards, yourSteps), ranked);
  // "Working" is what runs, by Active work's rule, never a count of board steps.
  const { working } = workingNow(portfolio.data?.projects ?? []);
  // Calm is a fact only once the cards have been read: "can't tell" is never drawn as calm (docs/design/calm/README.md §4.2).
  const cardsKnown = cards.state === "ready" && portfolio.state === "ready" && board.state === "ready" && !currentPriority?.unread;
  const chosenHeld = chosen?.kind === "card" && held.some(({ id }) => id === chosen.id);
  const stage = chosenHeld ? { kind: "gone" as const, what: "This request is waiting." } :
    stageFor(chosen, b, currentPriority && !chosen ? [] : allOpen, pick, cardsKnown && !heldLine && priority.state !== "reading", stopped);
  const ideaProject = full.projects.find(({ slug }) => slug === catchUpProject(
    stage.kind === "step" ? stage.step.project : stage.kind === "card" ? stage.card.project : null,
    full.projects,
  ));
  // The unfinished step the operator opened on the stage: it shows its working record, and an idea kept now is linked to it.
  const openStep = overHttp && !step && chosen?.kind === "step" && stage.kind === "step" && !isStepDone(stage.step) ? stage.step : null;
  // A chosen card can't be called answered until the cards have been read.
  const cardsUnknown = chosen?.kind === "card" && !cards.data;
  // What the stage shows is not repeated in the index below it.
  // On a retained stale order the unchosen stage isn't drawn, so it holds back nothing from the index.
  const stageHidden = !chosen && sharedStale;
  const stageCardId = stageHidden ? undefined : stage.kind === "card" ? stage.card.id : stage.kind === "step" ? stage.card?.id : undefined;
  const open = allOpen.filter((c) => c.id !== stageCardId);
  const focusedStep = !stageHidden && stage.kind === "step" ? stage.step.code : null;

  // Arrival: the digest line once per return, the calm sentence once per visit (<Arrival>).
  const empty = stage.kind === "calm" && !hasFocusWork(b, portfolio.data);
  // "Nothing needs you" only when the one number agrees (issue 3990): the shared order leads the stage without the cards.
  const calm = stage.kind === "calm" && !empty && !cardsUnknown && needsYou === 0 ? calmWords(b, pick, portfolio.data) : null;

  return (
    <div className="stack-group focus">
      {exit}
      <GovernedActivations />
      {[board, cards, portfolio, priority].some((r) => r.state === "error") && <button className="btn" onClick={refresh}>Refresh Focus</button>}
      <Stale read={board} />
      <Stale read={cards} />
      <Stale read={portfolio} />
      {cards.state === "error" && !cards.data && <Failed error={new Error(`Cards waiting for you couldn't be read: ${cards.error.message}`)} />}
      {portfolio.state === "error" && !portfolio.data && <Failed error={new Error(`Projects couldn't be read: ${portfolio.error.message}`)} />}
      {(cards.state === "reading" && !cards.data) || (portfolio.state === "reading" && !portfolio.data) ? <Reading what="cards waiting for you" /> : null}
      {/* One quiet line, not a big panel (text never sits on the bare sky): the loop switch and when the board was read. The counts are for listeners; the eye has the header's badge. */}
      <header className="panel row focus-header">
        <h1 className="sr-only">Focus</h1>
        <p className="sr-only">{focusCounts(cards.data && portfolio.data ? needsYou : null, working)}</p>
        <LoopSwitch />
        <AsOf board={b} />
        <span className="grow" />
        {/* Owned here, not by the open step, so words being typed outlast a step that changes or finishes meanwhile. */}
        {!samples && <PassingIdea project={ideaProject && openStep?.project === ideaProject.slug ? { slug: ideaProject.slug, title: ideaProject.title, beside: `step:${openStep.code}` } : ideaProject} onKept={() => setIdeasKept((n) => n + 1)} />}
        <a className="btn brief-link" href={href({ name: "brief" })}>
          Today's brief
        </a>
      </header>

      {goal && <DailyGoalPanel key={goal.day} goal={goal} suggestion={recommended?.title ?? pick?.title} />}
      {goal && !samples && <DayFitPanel key={`fit:${goal.day}`} base={dayFit} energy={energy} setEnergy={setEnergy} focus={shared ? recommended : undefined} />}
      {!samples && (reservation || portfolio.data) && <CreativeBlock projects={portfolio.data?.projects ?? []} reservation={reservation} />}
      {!samples && <BackAsYouAsked />}
      {portfolio.data && <ActiveWork projects={portfolio.data.projects} people={people.data ?? []} />}
      {!periodStep && !walkStep && <Arrival digest={digest.data ?? null} needsYou={needsYou} settled={digest.state !== "reading" && cards.state !== "reading" && portfolio.state !== "reading"} calm={calm ? `${calm.sentence} ${calm.line}` : null} calmSaid={calmSaid} />}
      {heldLine && <p className="panel t-small">{heldLine}</p>}
      {priorityNotice && <p className="panel t-small">{priorityNotice}</p>}

      {/* The same next step the Project page shows (components/SharedNext.tsx), or the precise reason nothing is next. */}
      {!chosen && shared && <SharedNext budget={{ available, setAvailable, energy, setEnergy }} />}
      {!chosen && !shared && priority.state !== "reading" && recommended ? (
        <section className="panel next-up stack" aria-label="Do this next" data-work-revision={priority.data?.revision}>
          <a className="btn btn-wrap" href={priorityHref(recommended)}>{withoutCode(recommended.title)}</a>
          {recommended.explanation && <p className="t-small">{recommended.explanation}</p>}
          {!priority.data?.rotationAvailable && <p className="t-small">{ROTATION_UNAVAILABLE}</p>}
          <p className="t-small">This host doesn't report project status, so Focus shows its order without a milestone or idle cause.</p>
        </section>
      ) : null}
      {!chosen && (priority.state === "reading" || ranked?.length || sharedStale) ? null : !chosen && heldLine ? null : empty ? (
        <EmptyBoard projects={b.projects.length} />
      ) : cardsUnknown ? (
        cards.state === "error" ? <Failed error={new Error(`That card couldn't be read: ${cards.error.message}`)} /> : <Reading what="that card" card="standard" />
      ) : (
        <Stage stage={stage} chosen={chosen} board={b} brandOf={brandOf} people={people.data ?? []} portfolio={portfolio.data ?? null} pick={pick}
          recordOpen={!!openStep} ideasKept={ideasKept} needsYou={needsYou} />
      )}
      {chosen && recommended && (chosen.kind !== recommended.target.kind || chosen.id !== recommended.target.id) && (
        <p className="panel t-small" data-work-revision={priority.data?.revision}>Next suggestion · <a href={priorityHref(recommended)}>{withoutCode(recommended.title)}</a></p>
      )}

      {chosen?.kind === "step" && stage.kind === "step" && !isStepDone(stage.step) && (
        <div className="row">
          {/* The whole app becomes the protected view until the operator ends it (App.tsx, views/ProtectedFocus.tsx). */}
          <ProtectFocusButton target={{ kind: "step", id: stage.step.code, project: stage.step.project, title: stage.step.title }} />
          {samples && <button className="btn" onClick={() => setPeriodStep(stage.step)}>Rehearse a focus period</button>}
        </div>
      )}
      {periodStep && <FocusPeriod step={periodStep} board={full} onClose={() => setPeriodStep(null)} />}
      {samples && chosen?.kind === "step" && stage.kind === "step" && !isStepDone(stage.step) && (
        <button className="btn" onClick={() => setWalkStep(stage.step)}>Rehearse walking away</button>
      )}
      {walkStep && <WalkAway step={walkStep} board={full} onClose={() => setWalkStep(null)} />}

      {digest.data?.since && <DigestLine digest={digest.data} needsYou={needsYou} board={b} brandOf={brandOf} />}
      {open.length + stopped.length > 0 && <WaitingCards cards={open} steps={stopped} total={needsYou} portfolio={portfolio.data ?? null} unverified={sharedStale} />}
      <Notices board={b} />
      <AsideNotices board={full} />

      {portfolio.data && <PlansWaiting portfolio={portfolio.data} />}

      {b.projects.map((project) => (
        <ProjectSection key={project.slug} project={project} board={b} brand={brandOf(project.slug)} people={people.data ?? []} focused={focusedStep}
          cards={open.filter((c) => c.project === project.slug).length}
          needsYou={needsYouCount(allCards.filter((c) => c.project === project.slug), yourSteps.filter((st) => st.project === project.slug))}
          working={workingNow((portfolio.data?.projects ?? []).filter((p) => p.slug === project.slug)).working} />
      ))}

      <Shelf board={full} brandOf={brandOf} ideas={overHttp && ideaProject && <PassingIdeasOnShelf key={ideaProject.slug} project={ideaProject} />} />

      {(!empty || b.projects.length > 0) && <div className="row">
        <a className="btn" href={href({ name: "new" })}>
          + New project
        </a>
      </div>}

      <FocusKeys board={b} cards={allOpen} stage={stage} chosen={chosen !== null} ranked={focusRanked} />

      {step && <StepSheet code={step} board={full} brand={brandOf(full.steps.find((s) => s.code === step)?.project ?? "")} people={people.data ?? []} cards={(cards.data ?? []).filter((card) => !held.includes(card))} portfolio={portfolio.data ?? null} />}
    </div>
  );
}

/** What the operator last put on the stage, kept while a step's sheet covers the board (the sheet's route doesn't carry it). */
export const remembered: { focus: BoardFocus | null; spokenSince: string | null } = { focus: null, spokenSince: null };

/** The board's own pick for the stage: a step waiting on an answer first, then the first step that isn't just running. */
export function boardPick(board: Board): BoardStep | null {
  const live = board.steps.filter((s) => !isStepDone(s));
  return live.find((s) => s.task?.status === "needs-you") ?? live.find((s) => s.task?.status !== "running") ?? null;
}

type StageState =
  | { kind: "step"; step: BoardStep; card?: DecisionCard }
  | { kind: "card"; card: DecisionCard }
  | { kind: "gone"; what: string }
  /** Nothing needs the operator (docs/design/calm/README.md §4.1): the default stage then. */
  | { kind: "calm" }
  | { kind: "empty" };

/**
 * What the stage holds. An explicit choice stays put through refreshes; one that's gone says so instead of jumping.
 * With no choice, nothing needing the operator and the cards read (`cardsKnown`), the stage is calm.
 */
export function stageFor(focus: BoardFocus | null, board: Board, cards: DecisionCard[], pick: BoardStep | null, cardsKnown = true, stopped: readonly Pick<YourStep, "code">[] = []): StageState {
  const withCard = (step: BoardStep): StageState => {
    const card = step.task?.openCardId ? cards.find((c) => c.id === step.task?.openCardId) : undefined;
    return card ? { kind: "step", step, card } : { kind: "step", step };
  };
  if (focus?.kind === "step") {
    const step = board.steps.find((s) => s.code === focus.id);
    return step ? withCard(step) : { kind: "gone", what: `${focus.id} is no longer on the board.` };
  }
  if (focus?.kind === "card") {
    const card = cards.find((c) => c.id === focus.id);
    return card ? { kind: "card", card } : { kind: "gone", what: cardsKnown ? "That request is no longer open." : "That request couldn't be verified." };
  }
  const first = cards.find(needsYouNow);
  if (first) return { kind: "card", card: first };
  // A plan stopped at the operator needs them too (design/attention.ts): its step leads, so the stage never says calm beside a badge.
  const mine = stopped.map(({ code }) => board.steps.find((s) => s.code === code && !isStepDone(s))).find(Boolean);
  if (mine) return withCard(mine);
  if (cardsKnown) return { kind: "calm" };
  return pick ? withCard(pick) : { kind: "empty" };
}

/** A conversation task can be running before the first board import. */
export function hasFocusWork(board: Board, portfolio?: PortfolioT | null): boolean {
  return board.steps.length > 0 || !!portfolio?.projects.some((p) => (p.activeTasks?.length ?? p.counts.running) > 0);
}

/**
 * The calm stage's words (docs/design/calm/README.md §4.2): the one plain
 * sentence, and one line on what is moving. Pure, so the same words are
 * tested, shown and spoken.
 */
export function calmWords(board: Board, pick: BoardStep | null, portfolio?: PortfolioT | null, needsYou = 0): { sentence: string; line: string } {
  const live = board.steps.filter((s) => !isStepDone(s));
  const title = (slug: string) => board.projects.find((p) => p.slug === slug)?.title ?? slug;
  const running = live.filter((s) => s.task?.status === "running");
  const stuck = live.filter(failedForYou);
  const parts: string[] = [];
  const now = portfolio ? workingNow(portfolio.projects) : { working: running.length, projects: new Set(running.map((s) => s.project)).size };
  const active = portfolio?.projects.flatMap((p) => p.activeTasks ?? []) ?? [];
  const stalled = active.filter((t) => t.state === "stuck").length;
  if (now.working > 0) {
    parts.push(`${now.working} working on ${now.projects} ${now.projects === 1 ? "project" : "projects"}.`);
  } else if (!stalled) {
    parts.push(board.killed ? "Nothing is running. The loop is off." : "Nothing is running.");
  }
  if (stalled) parts.push(`${stalled} ${stalled === 1 ? "worker is" : "workers are"} stuck.`);
  const pending = active.filter((t) => t.state === "review").length;
  if (pending) parts.push(`${pending} awaiting merge.`);
  if (stuck.length > 0) parts.push(`${stuck.length} stuck: ${title(stuck[0].project)}'s ${withoutCode(stuck[0].title).replace(/[.!?]+$/, "")}.`);
  if (pick && !failedForYou(pick)) parts.push(`Next up: ${title(pick.project)}'s ${withoutCode(pick.title).replace(/[.!?]+$/, "")}.`);
  // The sentence says the badge's number (issue 3990): a plan stopped at the operator with no board step still needs them.
  const sentence = needsYou > 0 ? `${needsYou} ${needsYou === 1 ? "thing needs" : "things need"} you.` : "Nothing needs you.";
  return { sentence, line: parts.join(" ") };
}

/**
 * Focus's two numbers, said in one line for listeners (the eye has the badge
 * and Active work): what needs the operator, by the one rule, and what is
 * working. `needsYou` null: the cards or projects aren't read yet, so no count
 * is claimed. Pure, so the same words are tested and shown.
 */
export function focusCounts(needsYou: number | null, working: number): string {
  const need = needsYou === null ? "" : needsYou === 0 ? "Nothing needs you." : `${needsYou} ${needsYou === 1 ? "thing needs" : "things need"} you.`;
  return [need, working > 0 ? `${working} working.` : "Nothing is working."].filter(Boolean).join(" ");
}

/** The order "n" walks: cards waiting, then each open step the operator can act on, board order. */
export function focusOrder(board: Board, cards: DecisionCard[]): BoardFocus[] {
  const stepCards = new Set(board.steps.flatMap((s) => (s.task?.openCardId ? [s.task.openCardId] : [])));
  return [
    ...cards.filter((c) => !stepCards.has(c.id)).map((c): BoardFocus => ({ kind: "card", id: c.id })),
    ...board.steps.filter((s) => !isStepDone(s) && s.task?.status !== "running").map((s): BoardFocus => ({ kind: "step", id: s.code }))
  ];
}

/** "n" puts the next thing on the stage, Escape hands the stage back to the board. Typing in a field, or a sheet open, wins. */
function FocusKeys({ board, cards, stage, chosen, ranked }: { board: Board; cards: DecisionCard[]; stage: StageState; chosen: boolean; ranked?: RankedWork[] }) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (document.querySelector("dialog[open], [role='dialog']")) return;
      if (e.key === "n") {
        if (ranked) {
          if (ranked.length === 0) return;
          const id = stage.kind === "card" ? stage.card.id : stage.kind === "step" ? stage.step.code : null;
          const at = chosen ? ranked.findIndex(({ target }) => target.id === id && target.kind === stage.kind) : -1;
          const next = ranked[(at + 1) % ranked.length];
          if (next && ranked[at] !== next) {
            e.preventDefault();
            window.location.hash = priorityHref(next);
          }
          return;
        }
        const order = focusOrder(board, cards);
        if (order.length === 0) return;
        const onStage = (f: BoardFocus) => (stage.kind === "card" ? f.kind === "card" && f.id === stage.card.id : stage.kind === "step" && f.kind === "step" && f.id === stage.step.code);
        // From the board's own pick, "next" starts at the top (cards first) and skips what's already showing.
        const at = chosen ? order.findIndex(onStage) : -1;
        const rest = [...order.slice(at + 1), ...order.slice(0, at + 1)].filter((f) => !onStage(f));
        if (rest.length === 0) return;
        e.preventDefault();
        go({ name: "board", step: null, focus: rest[0] });
      } else if (e.key === "Escape" && parse(window.location.hash).name === "board" && window.location.hash.startsWith("#/focus/")) {
        e.preventDefault();
        go({ name: "board", step: null, home: "full" });
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [board, cards, stage, chosen, ranked]);
  return null;
}

/**
 * Nothing needs the operator: one plain sentence with the green check, one
 * quiet line on what is moving, and no amber. With voice on, Focus says the
 * sentence once per visit, the first time it is calm; Arcadia speaks only in answer to the
 * operator (VoiceProvider), and opening Focus is the operator's ask.
 */
function CalmStage({
  portfolio,
  board,
  pick,
  needsYou,
  heading,
  nextButton,
  foot
}: {
  portfolio: PortfolioT | null;
  board: Board;
  pick: BoardStep | null;
  needsYou: number;
  heading: RefObject<HTMLHeadingElement | null>;
  nextButton: ReactNode;
  foot: ReactNode;
}) {
  const { sentence, line } = calmWords(board, pick, portfolio, needsYou);
  return (
    <section className="panel next-up stack calm-stage" aria-labelledby="stage-title">
      <div className="row" style={{ alignItems: "flex-start" }}>
        <StatusGlyph status="done" size="lg" />
        <div className="grow stack" style={{ gap: "var(--space-gap-tight)" }}>
          <h2 id="stage-title" ref={heading} tabIndex={-1} className="t-title">
            {sentence}
          </h2>
          <p className="t-small" style={{ margin: 0 }}>
            {line}
          </p>
        </div>
      </div>
      {nextButton && <div className="row" style={{ justifyContent: "flex-end" }}>{nextButton}</div>}
      {foot}
    </section>
  );
}

/**
 * Arrival (docs/design/calm/README.md §4.3, §7): the digest line is said once
 * per return and the calm sentence once per visit to Focus, in one utterance
 * so neither cuts the other off. With voice on it is spoken (or captioned and
 * announced, per read-back); with voice off the live region announces the
 * digest line once. Draws nothing.
 */
function Arrival({ digest, needsYou, settled, calm, calmSaid }: { digest: Digest | null; /** The one number, said as "need you" (digestSentence). */ needsYou?: number; settled: boolean; calm: string | null; calmSaid: RefObject<boolean> }) {
  const voice = useVoice();
  const announcer = useAnnouncer();
  const since = digest?.since ?? null;
  const line = digest ? digestSentence(digest, new Date(), undefined, needsYou) : null;
  useEffect(() => {
    if (!settled) return;
    const fresh = line && since && since !== remembered.spokenSince ? line : null;
    if (!voice) {
      if (fresh) announcer.announce(`digest:${since}`, fresh);
      return;
    }
    const parts: string[] = [];
    if (fresh) {
      remembered.spokenSince = since;
      parts.push(fresh);
    }
    if (calm && !calmSaid.current) {
      calmSaid.current = true;
      parts.push(calm);
    }
    if (parts.length > 0) voice.say(parts.join(" "));
  }, [settled, voice, announcer, since, line, calm]);
  return null;
}

/*
 * No seen marks from looking: Focus open, visible, on the paired big screen,
 * scrolled or left on a timer records nothing (Zen launchpad plan,
 * zen-handoffs). Only the operator's "Got it" acknowledges the recap, and
 * only through the time it was composed.
 */
const ackRecap = (digest: Digest) => async (s: OperatorSource) => {
  const marks = await s.seen!({ ack: true, ...(digest.at ? { through: digest.at } : {}) });
  // The same explicit acknowledgement moves Zen's "what finished" cutoff on this device, through the same snapshot.
  if (marks.ackedThrough) markLooked(new Date(marks.ackedThrough));
  return marks;
};

const DIGEST_WORD: Record<"needYou" | "stuck" | "merged", string> = { needYou: "Needs you", stuck: "Stuck", merged: "Merged" };

/**
 * The since-you-were-away line (docs/design/calm/README.md §4.3): one
 * disclosure whose name is the whole sentence; open, one row per item (need
 * you, then stuck, then merged, newest first), each opening its object.
 * "Got it" folds it away until the next return.
 */
function DigestLine({ digest, needsYou = digest.needYou.length, board, brandOf }: { digest: Digest; needsYou?: number; board: Board; brandOf: (slug: string) => Brand | null }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const { run, busy } = useWrite();
  const now = new Date();
  const sentence = digestSentence(digest, now, undefined, needsYou) ?? "";
  const rows = digestRows(digest);
  const shown = all ? rows : rows.slice(0, DIGEST_ROWS);
  const group = (r: DigestRow) => (digest.needYou.includes(r) ? "needYou" : digest.stuck.includes(r) ? "stuck" : "merged");
  const projectTitle = (slug: string) => board.projects.find((p) => p.slug === slug)?.title ?? brandOf(slug)?.name ?? slug;
  const link = (r: DigestRow): string => {
    if (r.kind === "card") return href({ name: "board", step: null, focus: { kind: "card", id: r.id } });
    const step = board.steps.find((s) => s.task?.id === r.id || s.taskId === r.id);
    return step ? href({ name: "board", step: null, focus: { kind: "step", id: step.code } }) : href({ name: "project", slug: r.project, tab: "map", sheet: { kind: "task", id: r.id } });
  };
  const counts = [
    { key: "merged", n: digest.merged.length, word: "merged", status: "done" as const },
    { key: "stuck", n: digest.stuck.length, word: "stuck", status: "failed" as const },
    { key: "needYou", n: needsYou, word: "need you", status: needsYou > 0 ? ("attention" as const) : ("idle" as const) }
  ];
  if (rows.length === 0) {
    return (
      <section className="panel row digest-line" aria-label="Since you were away">
        <span className="grow">{sentence}</span>
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void run(ackRecap(digest))}>
          Got it
        </button>
      </section>
    );
  }
  return (
    <section className="panel stack digest-line" aria-label="Since you were away" style={{ gap: "var(--space-gap-tight)" }}>
      <button type="button" className="row digest-toggle" aria-expanded={open} aria-controls="digest-rows" aria-label={`${sentence} ${open ? "Hide each." : "Show each."}`} onClick={() => setOpen((o) => !o)}>
        <span aria-hidden="true">{sentence.slice(0, sentence.indexOf(":") + 1)}</span>
        {counts.map((c) => (
          <span key={c.key} className="row-tight" aria-hidden="true">
            <StatusGlyph status={c.status} size="sm" />
            {c.n} {c.word}
          </span>
        ))}
        <span className="grow" />
        <span aria-hidden="true">{open ? "⌃" : "⌄"}</span>
      </button>
      {open && (
        <div id="digest-rows" className="stack" style={{ gap: "var(--space-gap-tight)" }}>
          <ul className="digest-rows" role="list" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {shown.map((r) => {
              const at = r.at ? sinceClock(r.at, now) : null;
              return (
                <li key={`${r.kind}:${r.id}`}>
                  <a className="row digest-row" href={link(r)} aria-label={`${DIGEST_WORD[group(r)]}: ${withoutCode(r.title)}, ${projectTitle(r.project)}${at ? `, ${at}` : ""}${r.new ? ", new" : ""}.`}>
                    <StatusGlyph status={r.status} size="sm" />
                    <span className="t-small muted">{projectTitle(r.project)}</span>
                    <span className="grow">{withoutCode(r.title)}</span>
                    {at && r.at && (
                      <time className="t-small muted" dateTime={r.at} title={new Date(r.at).toString()}>
                        {at}
                      </time>
                    )}
                    {r.new && <span className="t-small">new</span>}
                    <span aria-hidden="true">›</span>
                  </a>
                </li>
              );
            })}
          </ul>
          <div className="row" style={{ justifyContent: "flex-end" }}>
            {!all && rows.length > DIGEST_ROWS && (
              <button type="button" className="btn btn-quiet" onClick={() => setAll(true)}>
                Show {rows.length - DIGEST_ROWS} more
              </button>
            )}
            <button type="button" className="btn" disabled={busy} onClick={() => void run(ackRecap(digest))}>
              Got it
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** The off-switch and launching-off notices, folded to one line; the commands wait behind it. */
function Notices({ board }: { board: Board }) {
  const launchOff = !board.launch.on && board.steps.some((s) => s.kind !== "you");
  if (!board.killed && !launchOff) return null;
  const reason = board.killed ? "the OFF switch is set" : (board.launch.reason?.replace(/\.$/, "") ?? "launching is off on this host");
  return (
    <details className="panel notice-line">
      <summary className="row-tight">
        <StatusGlyph status={board.killed ? "blocked" : "idle"} size="md" />
        <span className="grow" role="status">Agent steps can't launch: {reason}.</span>
        <span className="t-small">How to turn it on</span>
      </summary>
      <div className="stack" style={{ gap: "var(--space-gap-tight)", paddingTop: "var(--space-gap-tight)" }}>
        {board.killed && (
          <>
            <p className="t-small" style={{ margin: 0 }}>
              Turning the loop on in the header clears the OFF switch, or run:
            </p>
            <CopyBlock text="pnpm arcadia loop on" />
          </>
        )}
        {launchOff && (
          <>
            <p className="t-small" style={{ margin: 0 }}>
              Launching is off here, so agent steps show their status but can't start. Stop the app and start it with:
            </p>
            <CopyBlock text={LAUNCH_COMMAND} />
          </>
        )}
      </div>
    </details>
  );
}

/** The one expanded thing on the page. */
function Stage({
  stage,
  chosen,
  board,
  brandOf,
  people,
  portfolio,
  pick,
  recordOpen,
  ideasKept,
  needsYou
}: {
  stage: StageState;
  chosen: BoardFocus | null;
  board: Board;
  brandOf: (slug: string) => Brand | null;
  people: Persona[];
  portfolio: PortfolioT | null;
  pick: BoardStep | null;
  recordOpen: boolean;
  /** How many ideas were kept from this view: a new one is read into the record. */
  ideasKept: number;
  /** The one number (design/attention.ts): the calm stage never says "Nothing needs you" beside a badge. */
  needsYou: number;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const selectedStepId = chosen?.kind === "step" ? chosen.id : undefined;
  const selection = useStepSelection(selectedStepId, stage.kind === "step" ? stage.step : undefined);
  // Only the operator's own move takes the reader to the stage: a refresh that changes the board's pick never pulls focus away.
  const key = chosen ? `${chosen.kind}:${chosen.id}` : "pick";
  const shown = useRef(key);
  useEffect(() => {
    if (shown.current === key) return;
    shown.current = key;
    heading.current?.focus();
  }, [key]);

  const label = chosen ? "In focus" : "Do this next";
  const nextButton = pick && !(stage.kind === "step" && stage.step.code === pick.code) && (
    <a className="btn btn-wrap" href={href({ name: "board", step: null, focus: { kind: "step", id: pick.code } })}>
      Next: {codeWord(pick.code)}{withoutCode(pick.title)}
    </a>
  );
  const foot = (
    <div className="row stage-foot">
      <span className="t-small grow key-hints" aria-hidden="true">
        <kbd>n</kbd> next{chosen ? <> · <kbd>Esc</kbd> back to the board's pick</> : null}
      </span>
      {chosen && (
        <a className="btn btn-quiet" href={href({ name: "board", step: null, home: "full" })} aria-label="Back to the board's pick">
          Board's pick
        </a>
      )}
    </div>
  );

  if (stage.kind === "calm") return <CalmStage portfolio={portfolio} board={board} pick={pick} needsYou={needsYou} heading={heading} nextButton={nextButton} foot={foot} />;

  if (selection.stale) {
    return <section className="panel next-up stack" aria-labelledby="stage-title">
      <h2 id="stage-title" ref={heading} tabIndex={-1}>This step changed.</h2>
      <button type="button" className="btn" onClick={selection.review}>Review this step again</button>
      {foot}
    </section>;
  }

  if (stage.kind === "empty" || stage.kind === "gone") {
    return (
      <section className="panel next-up stack" aria-labelledby="stage-title">
        <div className="row">
          <StatusGlyph status="done" size="lg" />
          <h2 id="stage-title" ref={heading} tabIndex={-1} className="t-heading grow">
            {stage.kind === "gone" ? stage.what : "Waiting for up-to-date requests."}
          </h2>
        </div>
        {nextButton && <div className="row" style={{ justifyContent: "flex-end" }}>{nextButton}</div>}
        {foot}
      </section>
    );
  }

  if (stage.kind === "card") {
    const proj = portfolio?.projects.find((p) => p.slug === stage.card.project) ?? null;
    return (
      <Scope kind="project" brand={proj?.brand ?? null}>
        <section className="panel next-up stack" aria-labelledby="stage-title">
          <div className="row-tight stage-eyebrow">
            <span className="sr-only">{label}</span>
            {proj && <Mark brand={proj.brand} size="md" fallback={proj.title} project={proj.slug} />}
            {proj && <span className="t-label">{proj.title}</span>}
          </div>
          <h2 id="stage-title" ref={heading} tabIndex={-1} className="sr-only">
            {withoutCode(stage.card.title)}
          </h2>
          <DecisionCardView key={stage.card.id} card={stage.card} />
          {foot}
        </section>
      </Scope>
    );
  }

  const { card } = stage;
  const step = selection.step ?? stage.step;
  const part = step.kind === "you" && step.planTask && !step.parked && !card && !isStepDone(step)
    ? step.instructions?.find((_, i) => !step.checked?.includes(i)) : undefined;
  const project = board.projects.find((p) => p.slug === step.project);
  const brand = brandOf(step.project);
  const done = isStepDone(step);
  return (
    <Scope kind="project" brand={brand}>
      <section className="panel next-up stack" aria-labelledby="stage-title">
        <div className="row-tight stage-eyebrow">
          <span className="sr-only">{label}</span>
          <Mark brand={brand} size="md" fallback={project?.title ?? step.project} project={step.project} />
          <span className="t-label">{project?.title}</span>
        </div>
        <div className="row" style={{ alignItems: "flex-start" }}>
          <StepGlyph step={step} size="xl" />
          <div className="grow stack" style={{ gap: "var(--space-gap-tight)" }}>
            <h2 id="stage-title" ref={heading} tabIndex={-1} className="t-title">
              {withoutCode(step.title)}
            </h2>
            {/* With a card open, the card is the whole story: the step's own words and the worker's summary would only repeat it. */}
            {part ? (
              <>
                {part.text !== step.title && <span>{actionText(part)}</span>}
                <StepAdvice line={part} />
                {step.planTask && <StepEstimateNote step={step} />}
                {step.frees && <span className="t-small">Frees up <strong>{step.frees}</strong></span>}
              </>
            ) : step.detail && !card && !done && (
              <Clamp key={step.code} lines={2}>
                <Markdown text={step.detail} compact />
              </Clamp>
            )}
            <span className="row-tight" style={{ flexWrap: "wrap" }}>
              {shownCode(step.code) && <span className="t-label step-code">{step.code}</span>}
              <KindTag step={step} />
              <BackMark step={step} />
              <span className="t-small">{card ? "Waiting for your answer." : latestLine(step, board, people)}</span>
            </span>
          </div>
        </div>
        {card ? (
          <DecisionCardView key={card.id} card={card} />
        ) : done ? (
          nextButton && <div className="row" style={{ justifyContent: "flex-end" }}>{nextButton}</div>
        ) : (
          <div className="row" style={{ justifyContent: "flex-end" }}>
            {step.kind !== "you" && (
              <a className="btn btn-quiet" href={href({ name: "board", step: step.code })}>
                Details
              </a>
            )}
            <StepAction step={step} board={board} large onSaved={selection.adopt} />
          </div>
        )}
        {recordOpen && !done && <OpenStepRecord key={step.code} step={step} ideasKept={ideasKept} />}
        {foot}
      </section>
    </Scope>
  );
}

/**
 * Plans across projects: drafts waiting for the operator's Start, one line
 * each (opening the plan's card in its room), and one quiet count of plans
 * running. Nothing is drawn when there is nothing to say.
 */
function PlansWaiting({ portfolio }: { portfolio: PortfolioT }) {
  const drafts = portfolio.projects.flatMap((proj) => (proj.plans?.toStart ?? []).map((plan) => ({ plan, proj })));
  const running = portfolio.projects.reduce((n, proj) => n + (proj.plans?.running ?? 0), 0);
  // The queue across projects: what Autopilot (or Start) takes next, folded to a count until asked.
  const next = portfolio.projects.flatMap((proj) => (proj.plans?.next ?? []).map((plan) => ({ plan, proj })));
  const [showNext, setShowNext] = useState(false);
  if (drafts.length === 0 && running === 0 && next.length === 0) return null;
  return (
    <section className="panel stack index-section" aria-labelledby="plans-title">
      <div className="row">
        <StatusGlyph status={drafts.length > 0 ? "waiting" : running > 0 ? "working" : "idle"} size="md" />
        <h2 id="plans-title" className="t-heading grow">
          Plans
        </h2>
        <span className="t-small muted">
          {[drafts.length > 0 ? `${drafts.length} ${drafts.length === 1 ? "plan" : "plans"} to start` : null, running > 0 ? `${running} ${running === 1 ? "plan" : "plans"} started` : null].filter(Boolean).join(" · ")}
        </span>
      </div>
      {drafts.length > 0 && (
        <ul className="steps">
          {drafts.map(({ plan, proj }) => (
            <li key={`${proj.slug}/${plan.id}`} className="step-row compact">
              <StatusGlyph status="waiting" size="md" label="Draft" />
              <a className="step-main" href={href({ name: "project", slug: proj.slug, tab: "map", sheet: { kind: "plan", id: plan.id } })} aria-label={`${plan.title}, draft plan, ${proj.title}. Open it to start.`}>
                <span className="step-line">
                  <Scope kind="project" brand={proj.brand}>
                    <Mark brand={proj.brand} size="md" fallback={proj.title} project={proj.slug} decorative />
                  </Scope>
                  <span className="step-title">{plan.title}</span>{" "}
                  <span className="t-small step-latest">Draft plan</span>
                </span>
              </a>
              <span className="chevron" aria-hidden="true" />
            </li>
          ))}
        </ul>
      )}
      {next.length > 0 && (
        <button type="button" className="node plans-fold" aria-expanded={showNext} onClick={() => setShowNext(!showNext)}>
          <StatusGlyph status="waiting" size="md" label="Up next" />
          <span className="grow">{queueLine(next.map(({ plan }) => plan))}</span>
          <span aria-hidden="true">{showNext ? "‹" : "›"}</span>
        </button>
      )}
      {showNext && (
        <ul className="steps" aria-label="Up next, in order">
          {next.map(({ plan, proj }) => (
            <li key={`${proj.slug}/${plan.id}`} className="step-row compact">
              <StatusGlyph status={plan.paused ? "idle" : "waiting"} size="md" label={plan.paused ? "Paused" : "Up next"} />
              <a className="step-main" href={href({ name: "project", slug: proj.slug, tab: "map", sheet: { kind: "plan", id: plan.id } })}>
                <span className="step-line">
                  <Scope kind="project" brand={proj.brand}>
                    <Mark brand={proj.brand} size="md" fallback={proj.title} project={proj.slug} decorative />
                  </Scope>
                  <span className="step-title">{plan.title}</span>
                  <span className="t-small step-latest">{plan.paused ? "Paused" : "Up next"}</span>
                </span>
              </a>
              <span className="chevron" aria-hidden="true" />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * What needs the operator, one line each: the cards (Answer puts one on the
 * stage), then the plans stopped at their own step (opening the step). The
 * count beside the heading is the one number (`total`, design/attention.ts),
 * the Focus badge's, so it counts a card already on the stage and any held
 * back by the shared order too (issue 3990).
 * `unverified`: the shared order couldn't refresh, so the rows only browse open requests and claim none needs the operator now.
 */
function WaitingCards({ cards, steps = [], total, portfolio, unverified = false }: { cards: DecisionCard[]; steps?: YourStep[]; total?: number; portfolio: PortfolioT | null; unverified?: boolean }) {
  const projectOf = (slug: string) => portfolio?.projects.find((x) => x.slug === slug) ?? null;
  const n = unverified || total === undefined ? cards.length + steps.length : total;
  const word = unverified ? (n === 1 ? "open request" : "open requests") : n === 1 ? "thing needs you" : "things need you";
  return (
    <section className="panel stack index-section" aria-labelledby="waiting-title">
      <div className="row">
        <StatusGlyph status="attention" size="md" />
        <h2 id="waiting-title" className="t-heading grow">
          {unverified ? "Open requests, not rechecked" : <>Needs <span className="t-accent">you</span></>}
        </h2>
        <span className="count" aria-hidden="true" title={`${n} ${word}`}>
          {n}
        </span>
        <span className="sr-only">
          {n} {word}
        </span>
      </div>
      <ul className="steps">
        {cards.map((c) => {
          const proj = projectOf(c.project);
          const to = href({ name: "board", step: null, focus: { kind: "card", id: c.id } });
          return (
            <li key={c.id} className="step-row compact">
              <StatusGlyph status={c.kind === "failed" || c.kind === "fix-it" ? "failed" : "attention"} size="md" />
              <a className="step-main" href={to} aria-label={`${unverified ? "Open" : "Answer"}: ${plainTitle(c.title)}${proj ? `, ${proj.title}` : ""}`}>
                <span className="step-line">
                  {proj && (
                    <Scope kind="project" brand={proj.brand}>
                      <Mark brand={proj.brand} size="md" fallback={proj.title} project={proj.slug} decorative />
                    </Scope>
                  )}
                  <span className="step-title">{withNames(plainTitle(c.title))}</span>{" "}
                  {proj && <span className="t-small step-latest">{proj.title}</span>}
                </span>
              </a>
              <span className="chevron" aria-hidden="true" />
            </li>
          );
        })}
        {steps.map((st) => {
          const proj = projectOf(st.project);
          const title = withoutCode(st.title);
          return (
            <li key={`${st.project}:${st.taskId}`} className="step-row compact">
              <StatusGlyph status="attention" size="md" />
              <a className="step-main" href={href({ name: "board", step: null, focus: { kind: "step", id: st.code } })} aria-label={`Your step: ${title}, in the plan “${st.plan.title}”${proj ? `, ${proj.title}` : ""}`}>
                <span className="step-line">
                  {proj && (
                    <Scope kind="project" brand={proj.brand}>
                      <Mark brand={proj.brand} size="md" fallback={proj.title} project={proj.slug} decorative />
                    </Scope>
                  )}
                  <span className="step-title">{title}</span>{" "}
                  <span className="t-small step-latest">Your step in “{st.plan.title}”</span>
                </span>
              </a>
              <span className="chevron" aria-hidden="true" />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function clock(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
}

/** When the board's status was last read, short ("13 min ago"), with a Refresh button where this host refreshes. The full sentence is the button's name. */
function AsOf({ board }: { board: Board }) {
  const { run, busy, error } = useWrite();
  const read = board.refreshedAt;
  const every = board.refresh.everyMinutes;
  const sentence = read
    ? `Board updated ${ago(read)}${board.refresh.on && every ? `, checked every ${every} min` : ""}.`
    : board.asOf
      ? `Board updated ${clock(board.asOf)}, read by hand.`
      : "";
  return (
    <div className="as-of">
      <span className="row-tight">
        <span className="t-small muted" aria-hidden="true">
          {busy ? (
            <>
              <span className="as-of-long">Reading GitHub…</span>
              <span className="as-of-short">Reading…</span>
            </>
          ) : read ? (
            <>
              <span className="as-of-word">Board updated </span>
              <time dateTime={read} title={`${clock(read)}. ${sentence}`}>
                <span className="as-of-long">{ago(read)}</span>
                <span className="as-of-short">{shortAgo(read)}</span>
              </time>
            </>
          ) : board.asOf ? (
            <>
              <span className="as-of-word">Board updated </span>
              <time dateTime={board.asOf} title={sentence}>
                {clock(board.asOf)}
              </time>
            </>
          ) : null}
        </span>
        {/* Only "Reading GitHub…" is announced; the sentence is read in place, so a poll that moves "13 min ago" stays quiet. */}
        <span className="sr-only" role="status" aria-live="polite">
          {busy ? "Reading GitHub…" : ""}
        </span>
        {!busy && sentence && <span className="sr-only">{sentence}</span>}
        {board.refresh.on && (
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => void run((s) => s.refreshBoard())} aria-label="Refresh status" title={sentence ? `Refresh. ${sentence}` : "Refresh"}>
            <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M13 8 A5 5 0 1 1 11.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              <path d="M12 1.5 V5 H8.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}
      </span>
      {error || board.unavailable ? (
        <p className="t-small" role="alert" style={{ margin: 0 }}>
          <StatusGlyph status="failed" size="sm" /> {error?.message ?? board.unavailable}
        </p>
      ) : board.refreshError ? (
        <p className="t-small" style={{ margin: 0 }}>
          <StatusGlyph status="failed" size="sm" /> The last refresh couldn't read GitHub: {board.refreshError}
        </p>
      ) : null}
    </div>
  );
}

function EmptyBoard({ projects }: { projects: number }) {
  const advanced = (
    <details>
      <summary>Advanced</summary>
      <p>Import a JSON board on the connected Mac, then refresh Focus.</p>
      <CopyBlock text="pnpm arcadia loop board import ~/focus-board.json" />
    </details>
  );
  if (projects > 0) {
    return (
      <section className="panel stack">
        <h2 className="t-heading">No steps yet</h2>
        <p>Open a project below and tell {coordinatorName()} what you want first.</p>
        {advanced}
      </section>
    );
  }
  return (
    <section className="panel stack">
      <h2 className="t-heading">Start with a project</h2>
      <p>Choose a folder on the connected Mac. {coordinatorName()} will help you plan the first steps.</p>
      <div>
        <a className="btn btn-primary btn-large" href={href({ name: "new" })}>
          New project
        </a>
      </div>
      <a className="btn" href="?source=fixtures#/">Explore sample projects in this browser</a>
      {advanced}
    </section>
  );
}

/** Words for the steps a folded project must not hide: anything waiting on the operator or failed. */
/** `working`: the project's workers running now (workingNow), which a board-step count would miss; absent, its running steps. */
export function attentionWords(steps: BoardStep[], working?: number): string[] {
  const live = steps.filter((s) => !isStepDone(s));
  const needs = live.filter((s) => s.task?.status === "needs-you").length;
  const failed = live.filter(failedForYou).length;
  const running = working ?? live.filter((s) => s.task?.status === "running").length;
  return [needs ? `${needs} needs you` : "", failed ? `${failed} failed` : "", running ? `${running} working` : ""].filter(Boolean);
}

/** One project, folded to a single line until opened. Opening one never closes another; nothing is remembered across reloads. */
function ProjectSection({ project, board, brand, people, focused, cards, needsYou = 0, working }: { project: BoardProject; board: Board; brand: Brand | null; people: Persona[]; focused: string | null; cards: number; /** This project's share of the one number (design/attention.ts). */ needsYou?: number; /** Its workers running now (workingNow). */ working?: number }) {
  const [expanded, setExpanded] = useState(false);
  const steps = board.steps.filter((s) => s.project === project.slug);
  const live = steps.filter((s) => !isStepDone(s));
  const done = steps.filter((s) => isStepDone(s));
  const groups = [...new Set(live.map((s) => s.group))];
  const id = `board-${project.slug}`;
  const attention = [...attentionWords(steps, working), ...(cards > 0 ? [`${cards} ${cards === 1 ? "card" : "cards"} waiting`] : [])];
  const hasFocus = focused !== null && steps.some((s) => s.code === focused);
  // The one number a folded project shows is its share of what needs the operator, by the one rule (design/attention.ts),
  // in amber; nothing else is drawn as a bare number (issue 3990). Failed and working steps are said in words.
  return (
    <Scope kind="project" brand={brand}>
      <section className="panel stack board-project" aria-labelledby={id} data-open={expanded ? "" : undefined}>
        <h2 className="board-project-head" style={{ margin: 0 }}>
          <button type="button" className="project-toggle" aria-expanded={expanded} aria-controls={`${id}-body`} onClick={() => setExpanded((v) => !v)}>
            <Mark brand={brand} size="md" fallback={project.title} project={project.slug} decorative />
            <span id={id} className="t-heading project-name">
              {project.title}
            </span>
            <span className="project-route" aria-hidden="true">
              <Route stops={steps.map((s) => ({ status: isStepDone(s) ? "done" : boardStepStatus(s).status, title: `${codeWord(s.code)}${s.title}` }))} label={project.title} />
            </span>
            <span className="t-small project-sum" aria-hidden="true">
              {steps.length === 0 ? "–" : `${done.length}/${steps.length}`}
            </span>
            {needsYou > 0 && (
              <span className="count" aria-hidden="true" title={`${needsYou} ${needsYou === 1 ? "needs" : "need"} you`}>
                {needsYou}
              </span>
            )}
            <span className="sr-only">
              {steps.length === 0 ? "No steps yet" : `${done.length} of ${steps.length} done`}
              {needsYou > 0 ? `, ${needsYou} ${needsYou === 1 ? "needs" : "need"} you` : ""}
              {attention.length > 0 ? `, ${attention.join(", ")}` : ""}
              {hasFocus && !expanded ? ", in focus" : ""}
            </span>
            <span className="chevron" aria-hidden="true" />
          </button>
        </h2>
        <div id={`${id}-body`} className="stack" hidden={!expanded} style={{ gap: "var(--space-gap-related)", display: expanded ? undefined : "none" }}>
          {(project.goal || project.registered) && (
            <div className="row">
              <span className="t-small grow">{project.goal}{project.goalMet ? ` ${project.goalMet}` : ""}</span>
              {project.registered && (
                <a className="btn btn-quiet" href={href({ name: "project", slug: project.slug, tab: "map", sheet: null })}>
                  Open project
                </a>
              )}
            </div>
          )}
          {project.stand.length > 0 && (
            <details className="stand">
              <summary className="t-small">
                Where it stands ({project.stand.length} {project.stand.length === 1 ? "note" : "notes"}
                {board.asOf ? `, written ${clock(board.asOf)}` : ""})
              </summary>
              <ul className="t-small">
                {project.stand.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </details>
          )}
          {groups.map((group) => (
            <StepGroup key={group} group={group} steps={live.filter((s) => s.group === group)} board={board} people={people} focused={focused} />
          ))}
          {done.length > 0 && (
            <details className="done-list">
              <summary className="t-small">
                <StatusGlyph status="done" size="sm" /> {done.length} done
              </summary>
              <ul className="done-lines">
                {done.map((s) => (
                  <li key={s.code} className="done-line">
                    <StepGlyph step={s} size="sm" />
                    <a href={href({ name: "board", step: null, focus: { kind: "step", id: s.code } })} aria-label={`Focus ${spokenCode(s.code)}${withoutCode(s.title)}, done`}>
                      {shownCode(s.code) && <span className="t-label step-code">{s.code}</span>} {withoutCode(s.title)}
                    </a>
                    <span className="t-small step-latest">{latestLine(s, board, people)}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </section>
    </Scope>
  );
}

/**
 * A step code worth showing: any but the loop's own machine codes
 * (DEPLOY-9CD0DA9035), which stay in the accessible name and the address.
 */
export function shownCode(code: string): boolean {
  return !generatedCode(code);
}

export function codeWord(code: string): string {
  return shownCode(code) ? `${code} ` : "";
}

/** A step's code as a screen reader says it, a pause after it ("Focus INPUT, Press one key"); a generated code is not said. */
export function spokenCode(code: string): string {
  return shownCode(code) ? `${code}, ` : "";
}

/** How many of a group's open steps show before "N more". */
export const GROUP_SHOWN = 3;

/** A group's open steps: the first few, then one "N more" line, so one busy group can't bury the board. */
function StepGroup({ group, steps, board, people, focused }: { group: string; steps: BoardStep[]; board: Board; people: Persona[]; focused: string | null }) {
  const [all, setAll] = useState(false);
  // The step in focus, or one that needs the operator, is never folded away.
  const loud = (s: BoardStep) => s.code === focused || s.task?.status === "needs-you" || failedForYou(s) || s.task?.status === "running";
  const shown = all || steps.length <= GROUP_SHOWN + 1 ? steps : steps.filter((s, i) => i < GROUP_SHOWN || loud(s));
  const hidden = steps.length - shown.length;
  return (
    <div className="stack" style={{ gap: "var(--space-gap-tight)" }}>
      <h3 className="t-label" style={{ margin: 0 }}>
        {group}
        {steps.length > GROUP_SHOWN + 1 && (
          <>
            <span className="count group-count" data-tone="quiet" aria-hidden="true">
              {steps.length}
            </span>
            <span className="sr-only">, {steps.length} steps</span>
          </>
        )}
      </h3>
      <ol className="steps">
        {shown.map((s) => (
          <StepRow key={s.code} step={s} board={board} people={people} focused={s.code === focused} />
        ))}
      </ol>
      {(hidden > 0 || all) && steps.length > GROUP_SHOWN + 1 && (
        <button type="button" className="btn btn-quiet more-steps" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `${hidden} more`}
        </button>
      )}
    </div>
  );
}

/** One step on one line: choosing the row puts it on the stage; its button still acts directly. */
function StepRow({ step, board, people, focused }: { step: BoardStep; board: Board; people: Persona[]; focused: boolean }) {
  const { status, word } = boardStepStatus(step);
  const loud = step.task?.status === "needs-you" || failedForYou(step);
  return (
    <li className="step-row compact" aria-current={focused ? "true" : undefined}>
      <StepGlyph step={step} size="md" />
      <a className="step-main" href={href({ name: "board", step: null, focus: { kind: "step", id: step.code } })} aria-label={`Focus ${spokenCode(step.code)}${withoutCode(step.title)}, ${word}`}>
        <span className="step-line">
          {shownCode(step.code) && <span className="t-label step-code">{step.code}</span>}
          <KindTag step={step} />
          <span className="step-title">{withoutCode(step.title)}</span>
          <BackMark step={step} />
          {loud && <span className="t-small step-word" data-status={status}>{word}</span>}
          {focused && <span className="t-small step-word">In focus</span>}
          <span className="t-small step-latest">{latestLine(step, board, people)}</span>
        </span>
      </a>
      <StepAction step={step} board={board} />
    </li>
  );
}

export function StepGlyph({ step, size }: { step: BoardStep; size: "sm" | "md" | "lg" | "xl" }) {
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

/** The operator's own step that this agent step prepares, when the board says so (BoardStep.prepares). */
export function preparationFor(step: BoardStep, board: Board): BoardStep | null {
  if (step.kind !== "you") return null;
  return board.steps.find((other) => other.kind !== "you" && other.prepares === step.code && other.project === step.project && !other.doneAt && !other.parked) ?? null;
}

/** Why no launch is permitted here right now, from what the host said; null when one is. */
export function launchBlocked(board: Board): { why: string; proposal: string } | null {
  if (!board.launch.on) {
    return { why: board.launch.reason ?? "Launching is off on this host.", proposal: `Proposal: start the app with launching on (${LAUNCH_COMMAND}), then launch it.` };
  }
  if (board.killed) return { why: "The OFF switch is set.", proposal: "Proposal: clear the OFF switch with `arcadia loop on`, then launch it." };
  return null;
}

const STAGE_STATUS = { reached: "done", waiting: "waiting" } as const;

/** Where a launch stands, each stage only on its evidence (client/launchProgress.ts). */
export function LaunchProgressView({ progress, full }: { progress: LaunchProgress; full: boolean }) {
  const status = progress.word === "Failed" ? "failed" : progress.word === "Finished" ? "done" : progress.word === "Running" ? "working" : "waiting";
  return (
    <div className="stack launch-progress" style={{ gap: "var(--space-gap-tight)" }}>
      <p className="t-small" role="status" data-launch={progress.word} style={{ margin: 0 }}>
        <StatusGlyph status={status} size="sm" label={progress.word} /> {progress.line}
      </p>
      {full && (
        <ol className="row-tight t-small" aria-label="Launch progress" style={{ listStyle: "none", margin: 0, padding: 0, flexWrap: "wrap" }}>
          {progress.stages.map(({ stage, reached, evidence }) => (
            <li key={stage} data-stage={stage} data-reached={reached ? "" : undefined} title={evidence ?? undefined}>
              <StatusGlyph status={STAGE_STATUS[reached ? "reached" : "waiting"]} size="sm" label={reached ? `${stage}: yes` : `${stage}: not yet`} /> {stage}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function StepAction({ step, board, large = false, onSaved }: { step: BoardStep; board: Board; large?: boolean; onSaved?: (step: BoardStep) => void }) {
  const { source, refresh } = useSourceWithRefresh();
  const pending = usePendingLaunch(step.code);
  const refusal = useLaunchRefusal(step.code);
  /** One deliberate press, new or asked again with its own key and reviewed revision. */
  const dispatch = async (entry: PendingLaunch) => {
    const current = pendingLaunch(step.code);
    if (current?.phase === "requested" && sameStep(step, current)) return;
    // Every later write is for this press only, compared by its key.
    const keep = (value: PendingLaunch | null) => settlePendingLaunch(step.code, entry.requestKey, value);
    setLaunchRefusal(step.code, null);
    setPendingLaunch(step.code, { ...entry, phase: "requested" });
    let saved: BoardStep;
    try {
      saved = await source.launchStep(step.code, entry.revision, entry.requestKey);
    } catch (error) {
      const launch = error instanceof OperatorError ? error.launch : undefined;
      if (hostRefused(error)) {
        // The host refused it with its reason, under its lock: nothing started for this key.
        if (keep(null)) setLaunchRefusal(step.code, (error as Error).message);
      } else if (launch?.outcome === "claimed" && launch.receipt) {
        // The host claimed this press's attempt, then its worker didn't start: that attempt is the receipt, shown from its record.
        keep({ ...entry, phase: "answered", receipt: { taskId: launch.receipt.taskId, attemptId: launch.receipt.attemptId } });
      } else {
        // Lost, or the launch lock was held (an earlier copy of this press may still be running): unknown, keeping its key.
        if (keep({ ...entry, phase: "unknown" }) && launch?.outcome === "busy") setLaunchRefusal(step.code, (error as Error).message);
      }
      refresh();
      return;
    }
    // The host answered: what this page does with the answer afterwards can't make it unknown again.
    // A late answer to a press since replaced adopts nothing: the newer press keeps the view.
    const receipt = saved.launchReceipt ? { taskId: saved.launchReceipt.taskId, attemptId: saved.launchReceipt.attemptId } : undefined;
    if (!keep({ ...entry, phase: "answered", ...(receipt ? { receipt } : {}) })) return refresh();
    try {
      onSaved?.(saved);
      notifyWrote();
    } catch {
      // A view or the shared session failing to take the answer leaves the receipt as it is; the next read shows it.
    } finally {
      refresh();
    }
  };
  const progress = launchProgress(step, pending);
  // A lost answer is checked by reading the board again, never by a second launch.
  const checking = progress?.word === "Checking start";
  useRefreshEvery(2_000, checking);
  const open = href({ name: "board", step: step.code });
  // One accent button on screen at a time: the hero's. Row actions stay neutral.
  const size = large ? " btn-primary btn-large" : "";
  const blocked = launchBlocked(board);
  let action: ReactNode = null;
  let proposal: string | null = null;
  if (step.kind === "you") {
    if (!step.doneAt) {
      action = (
        <a className={`btn${size}`} href={open}>
          {(step.checked?.length ?? 0) > 0 ? "Continue" : "Do it myself"}
        </a>
      );
    }
  } else if (!mayRequestLaunch(step) && step.task?.status !== "needs-you" && !(step.task?.status === "done" && step.task.pendingMerges[0])) {
    // (An Answer or a merge the step needs from the operator stays available below, whatever an unknown launch is doing.)
    // Requested, or its answer is unknown: no new press until the host shows what happened.
    if (checking) {
      const again = mayAskAgain(step, pending) ? pending : null;
      action = (
        <span className="row-tight">
          <button type="button" className="btn" onClick={refresh}>
            Check again
          </button>
          {again && (
            <button type="button" className="btn" onClick={() => void dispatch(again)} title="Sends this same request once more. If the host already has it, nothing new starts.">
              Ask the host again
            </button>
          )}
        </span>
      );
    }
  } else if (launchable(step)) {
    if (blocked) {
      // No permitted path: a proposal only, never a button that can't work.
      proposal = `${blocked.why} ${blocked.proposal}`;
    } else {
      const launch = () => {
        // The click boundary: another view of this step may have sent one already.
        if (!mayRequestLaunch(step)) return;
        void dispatch({ baseline: launchBaseline(step), phase: "requested", requestKey: newRequestKey(), project: step.project, ...(step.selectionRevision ? { revision: step.selectionRevision } : {}) });
      };
      action = (
        <button type="button" className={`btn${size}`} onClick={launch}>
          {step.task && step.task.attempts > 0 ? "Launch again" : "Launch agent"}
        </button>
      );
    }
  } else if (step.task?.status === "needs-you") {
    action = (
      <a className={`btn btn-answer${large ? " btn-large" : ""}`} href={open}>
        Answer
      </a>
    );
  } else if (step.task?.status === "done" && step.task.pendingMerges[0]) {
    action = <ExtLink url={step.task.pendingMerges[0]} className={`btn${large ? " btn-large" : ""}`} />;
  }
  // A row tells this device's own launch; the step's sheet (and the hero) tells any.
  const shown = progress && (pending || large) ? progress : null;
  return (
    <div className="step-action stack" style={{ gap: "var(--space-gap-tight)", alignItems: "flex-end" }}>
      {action}
      {shown && <LaunchProgressView progress={shown} full={large} />}
      {proposal && (
        <p className="t-small step-proposal" style={{ margin: 0 }}>
          {proposal}
        </p>
      )}
      {refusal && (
        <p className="t-small step-error" role="alert">
          <StatusGlyph status="failed" size="sm" /> {refusal} <SettingsFix slug={step.project} message={refusal} />
        </p>
      )}
    </div>
  );
}

/** The one line under a step: its latest news, in plain words. */
export function latestLine(step: BoardStep, board: Board, people: Persona[]): string {
  if (step.letGo && step.doneAt) return `Let go ${ago(step.doneAt)}${step.letGo.why ? `: ${step.letGo.why}` : "."}`;
  if (step.kind === "you") {
    const total = step.instructions?.length ?? 0;
    const ticked = step.checked?.length ?? 0;
    if (step.doneAt) return `Done ${ago(step.doneAt)}.`;
    const subtotal = step.planTask && !step.minutes ? instructionMinutes(step.instructions ?? []) : undefined;
    const time = step.minutes ? `About ${step.minutes} min. ` : subtotal ? `${subtotal} min for timed parts. ` : "";
    return ticked > 0 ? `${time}${ticked} of ${total} done.` : `${time}${total} ${total === 1 ? "step" : "steps"}.`;
  }
  if (step.doneAt) {
    if (step.doneBy === "merged") {
      const merged = (step.live?.prs ?? []).filter((pr) => pr.state === "merged").map((pr) => `#${pr.number}`);
      return `Done: ${merged.length > 0 ? merged.join(", ") : "its pull request"} merged ${ago(step.doneAt)}.`;
    }
    if (step.doneBy === "deployed") return `Done: live ${ago(step.doneAt)}.`;
    return `Marked done ${ago(step.doneAt)}.`;
  }
  const task = step.task;
  const prs = stepPrSentence(step);
  const busy = task?.status === "running" || task?.status === "needs-you" || task?.status === "failed" || (task?.status === "done" && task.pendingMerges.length === 0);
  if (prs && !busy) return prs;
  if (!task) {
    const project = board.projects.find((p) => p.slug === step.project);
    if (project && !project.registered) return "Register this project with Arcadia to launch it.";
    return step.kind === "agent-mac" ? "Runs on your Mac when you launch it." : "Ready when you are.";
  }
  if (task.status === "failed" && task.notYours) return notYoursLine(task.notYours);
  const name = people.find((p) => p.id === task.persona)?.name ?? task.persona;
  if (task.status === "running") return `${name} started ${task.last ? ago(task.last.startedAt) : "just now"}.`;
  if (task.status === "ready") return task.last?.summary ? `Last try: ${task.last.summary}` : "Ready when you are.";
  if (task.status === "done" && task.pendingMerges.length > 0) return `${task.last?.summary ?? "Done."} Waiting for you to merge.`;
  return task.last?.summary ?? `${name}: ${task.status}.`;
}

const RELATIVE = typeof Intl !== "undefined" && "RelativeTimeFormat" in Intl ? new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }) : null;

/** The board's age in a few characters ("10m", "3h", "8d"), for the narrowest phones. */
export function shortAgo(iso: string, now: number = Date.now()): string {
  // Rounded exactly as ago() rounds, so "8d" and "8 days ago" always agree.
  const minutes = Math.round((Date.parse(iso) - now) / 60_000);
  if (Number.isNaN(minutes)) return "";
  if (Math.abs(minutes) < 1) return "now";
  if (Math.abs(minutes) < 60) return `${Math.abs(minutes)}m`;
  const hours = Math.round(minutes / 60);
  return Math.abs(hours) < 24 ? `${Math.abs(hours)}h` : `${Math.abs(Math.round(hours / 24))}d`;
}

export function ago(iso: string, now: number = Date.now()): string {
  const minutes = Math.round((Date.parse(iso) - now) / 60_000);
  if (!RELATIVE || Number.isNaN(minutes)) return new Date(iso).toLocaleString();
  if (Math.abs(minutes) < 1) return "just now";
  if (Math.abs(minutes) < 60) return RELATIVE.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return RELATIVE.format(hours, "hour");
  return RELATIVE.format(Math.round(hours / 24), "day");
}
