import { useEffect, useRef, useState } from "react";
import type { DecisionCard, ProjectSummary, RankedWork } from "../contract/operator.ts";
import { notifyWrote, useAskAgain, useBump, useOverHttp, useRead, useSource } from "../client/data.tsx";
import { answerSoon, sendNow, undoAnswer, usePendingAnswer } from "../client/answerSoon.ts";
import { go, href, usePlace } from "../client/router.ts";
import { lastLooked, lastProject, setLastProject } from "../client/zen.ts";
import { HandledByItself, useHandled } from "../components/HandledByItself.tsx";
import { handledLine } from "../design/handled.ts";
import { homeReadGeneration, homeReadsLive, useHomeReadRetry, useHomeReadsLive, useHostReachable } from "../client/network.ts";
import { useSitesWaiting } from "../client/siteWaiting.ts";
import type { SiteWaiting } from "../contract/projectSite.ts";
import { SiteCard } from "./ProjectSite.tsx";
import { canClear, canLeave } from "../design/nextWords.ts";
import { withoutCovered } from "./NextStep.tsx";
import { placeIn, savedVisit } from "../client/nextVisit.ts";
import { askForPlan } from "../client/zenPlan.ts";
import { AgentsNow } from "../components/AgentsNow.tsx";
import { Mark } from "../components/Mark.tsx";
import { ProjectName } from "../components/ProjectGroups.tsx";
import { Scope } from "../components/Scope.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { speak, speechAvailable } from "../voice/speech.ts";
import {
  finishedLine,
  markName,
  markSaid,
  moreAfter,
  planReadBack,
  suggestProjects,
  tellMe,
  zenAskView,
  zenProjectName,
  zenResult,
  zenState,
  zenWords,
  type ZenChoice,
  ZEN_UNCHECKED,
  bodyRest
} from "./zen.ts";
import { Markdown } from "../components/Markdown.tsx";
import { needsYouNow } from "../design/attention.ts";
import { hearBackAfterAnswer } from "./hearBack.ts";
import { hasKeptDraft, RECOVERED_WORDS, useKeptText } from "../client/keptWords.ts";
import { heldRequestsLine, priorityHref, priorityRequests, PRIORITY_STALE, PRIORITY_UNAVAILABLE, ROTATION_UNAVAILABLE, useWorkPriority } from "../components/WorkPriority.tsx";

type Screen = "home" | "asks";
type SelectedRequest = Pick<DecisionCard, "id" | "selectionRevision">;
const SELECTED_REQUEST = "arcadia.zen.selected-request";
const START_DRAFT = "zen:start";

function lastSelectedRequest(): SelectedRequest | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(SELECTED_REQUEST) ?? "null") as SelectedRequest | null;
    return typeof value?.id === "string" && typeof value.selectionRevision === "string" ? value : null;
  } catch {
    return null;
  }
}

/**
 * Zen Mode (docs/design/zen/README.md): every screen is one plain sentence,
 * at most two big buttons and a quiet way back. Four walks from the home:
 * see what needs you, answer it (one ask at a time), start something (say
 * what you want; the draft comes back as a "Start it?" ask), and hear how
 * things are going ("Tell me"). Zen is a view: every action is an existing
 * call behind the same rules as the full app.
 */
export function Zen() {
  const place = usePlace();
  const composing = place.name === "board" && place.home === "start";
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const priority = useWorkPriority();
  const { sites } = useSitesWaiting();
  const overHttp = useOverHttp();
  const connected = useHostReachable();
  const fresh = useHomeReadsLive();
  useHomeReadRetry(overHttp, useAskAgain());
  const live = !overHttp || (fresh && portfolio.state === "ready" && cards.state === "ready" && priority.state === "ready");
  const [selected, setSelected] = useState<SelectedRequest | null>(lastSelectedRequest);
  const [screen, setScreen] = useState<Screen>(selected ? "asks" : "home");
  const select = (card: SelectedRequest | null) => {
    setSelected(card);
    try {
      if (card?.selectionRevision) sessionStorage.setItem(SELECTED_REQUEST, JSON.stringify({ id: card.id, selectionRevision: card.selectionRevision }));
      else sessionStorage.removeItem(SELECTED_REQUEST);
    } catch {
      // A disabled tab store still keeps the selection while the view is open.
    }
  };
  const [back, setBack] = useState(false);
  // A Start the host refused: kept here, because the answered card leaves the open list (and ZenAsk with it).
  const [refused, setRefused] = useState<{ card: DecisionCard; choice: ZenChoice } | null>(null);
  const p = portfolio.data;
  const left = cards.data ? cards.data.filter(needsYouNow).length : 0;
  // Back to calm by itself once the last ask is answered, so a later ask waits for "Show me" again.
  useEffect(() => {
    if (screen === "asks" && !selected && cards.data && left === 0) {
      setScreen("home");
      setBack(true);
    }
  }, [screen, selected, cards.data, left]);
  if (composing) return <ZenStart projects={p?.projects ?? []} live={live} onDone={() => go({ name: "board", step: null, home: "zen" })} />;
  // Never "All calm" before the asks are read: not knowing isn't calm.
  if (!p || !cards.data || (priority.state === "reading" && !priority.data)) {
    const failed = portfolio.state === "error" || cards.state === "error";
    return (
      <section className="zen" aria-busy="true">
        <div className="panel zen-panel">
          <h1 className="t-title zen-sentence">{overHttp && !connected ? "Arcadia can't be reached right now." : failed ? ZEN_UNCHECKED : "One moment."}</h1>
        </div>
        <ZenFoot />
      </section>
    );
  }
  // A deploy step that publishing a waiting site covers isn't asked as well.
  const covered = new Set(sites.flatMap(({ steps }) => steps));
  const uncovered = ({ target }: RankedWork) => !(target.kind === "step" && covered.has(target.id));
  const next = priority.data?.next ? withoutCovered(priority.data.next, covered) : null;
  // With the next step sorted out (src/loop/nextStep.ts), the home names the same step that screen opens on, and never one that can leave the list instead.
  const spot = next ? placeIn(next.order, savedVisit()) : null;
  const shown = spot?.list[spot.index];
  const sorted = (ranked: RankedWork[]) => (next ? [...(shown ? [shown] : []), ...next.order.filter((step) => step !== shown)].flatMap(({ id }) => ranked.find((item) => item.id === id) ?? []) : ranked);
  const currentPriority = priority.data ? { ...priority.data, ranked: priority.data.ranked.filter(uncovered) } : null;
  const choices = sorted(currentPriority?.ranked ?? []);
  const recommendation: RankedWork | undefined = choices[0];
  const leaving = next ? canLeave(next) : 0;
  const { eligible, held } = priorityRequests(cards.data, currentPriority);
  const state = zenState(p, cards.data, currentPriority ? eligible : undefined, currentPriority?.unread, currentPriority?.ranked);
  const heldLine = heldRequestsLine(held.length);
  const projectOf = (slug: string) => p.projects.find((project) => project.slug === slug) ?? null;
  const home = () => {
    select(null);
    setScreen("home");
    setBack(true);
  };
  if (refused) {
    return <ZenRefused card={refused.card} choice={refused.choice} project={projectOf(refused.card.project)} projects={p.projects} onDone={() => setRefused(null)} />;
  }
  if (live && screen === "asks" && (selected || state.asks.length > 0)) {
    const current = selected ? state.asks.find((card) => card.id === selected.id) : state.asks[0];
    if (selected && (!current || current.selectionRevision !== selected.selectionRevision)) {
      return <section className="zen"><div className="panel zen-panel stack" role="status">
        <h1 className="t-title">{held.some(({ id }) => id === selected.id) ? heldRequestsLine(1) : "This request changed."}</h1>
        {current && <button type="button" className="btn" onClick={() => {
          if (undoAnswer(current.id)) select(current);
        }}>Review this request again</button>}
        <button type="button" className="btn" onClick={home}>Back to calm</button>
      </div></section>;
    }
    if (!current) return null;
    return (
      <ZenAsk
        key={`${current.id}:${current.selectionRevision ?? ""}`}
        card={current}
        left={Math.max(0, state.asks.length - 1)}
        project={projectOf(current.project)}
        projects={p.projects}
        onBack={home}
        onRefused={(card, choice) => setRefused({ card, choice })}
        onSent={selected ? home : undefined}
      />
    );
  }
  const awaiting = held.length > 0 && state.sentence === "All calm.";
  const first = state.asks[0];
  const opensCard = first?.kind === "fix-it" || first?.kind === "product-outage";
  const askHref = opensCard ? href({ name: "board", step: null, focus: { kind: "card", id: first.id } }) : null;
  const stopped = state.steps[0];
  const showHref = recommendation && (recommendation.target.kind !== "card" || !first || opensCard) ? priorityHref(recommendation) :
    opensCard ? href({ name: "board", step: null, focus: { kind: "card", id: first.id } }) :
    !first && stopped ? href({ name: "board", step: null, focus: { kind: "step", id: stopped.code } }) : null;
  // The one number (design/attention.ts): the asks and the plans stopped at the operator.
  const counted = state.asks.length + state.steps.length;
  return (
    <ZenHome
      sentence={!live ? connected ? "Checking for current work." : "Arcadia can't be reached right now."
        : recommendation && recommendation.target.kind !== "card" && counted === 0 ? "There’s a next step." : !recommendation && leaving > 0 && counted === 0 && state.sentence === "All calm." ? "Your list can get shorter." : !recommendation && !!next?.behind.length && !awaiting && sites.length === 0 && state.sentence === "All calm." ? "Nothing for you right now." : awaiting ? heldLine : sites.length > 0 && state.sentence === "All calm." ? !sites.every((site) => site.state === "ready") ? "A site needs a look." : sites.length === 1 ? "A site is ready for you." : "Some sites are ready for you." : state.sentence}
      // What was calm when it was last read says nothing about now.
      line={!live && !recommendation && state.asks.length === 0 ? "" : recommendation && recommendation.target.kind !== "card" ? zenWords(recommendation.title, p.projects) ?? "There’s work ready to review." : awaiting || (sites.length > 0 && state.sentence === "All calm.") ? "" : state.line}
      heldLine={awaiting && !recommendation ? "" : heldLine}
      priorityNotice={priority.state === "error" && currentPriority ? PRIORITY_STALE : currentPriority ? "" : PRIORITY_UNAVAILABLE}
      sites={live ? sites : []}
      asks={state.asks}
      amber={counted > 0}
      projects={p.projects}
      onShow={() => {
        if (overHttp && !homeReadsLive()) return;
        if (recommendation && !state.asks[0]) return;
        if (currentPriority || state.asks[0]?.selectionRevision) select(state.asks[0]);
        setScreen("asks");
      }}
      live={live}
      alternatives={next ? [] : choices.slice(1)}
      askHref={askHref}
      why={next?.order.find(({ id }) => id === recommendation?.id)?.why}
      leaving={leaving}
      nextStep={!!next && (choices.length > 0 || canClear(next) || next.behind.length > 0)}
      backHome={back}
      recommendation={recommendation}
      showHref={showHref}
      revision={priority.data?.revision}
      rotationAvailable={priority.data?.rotationAvailable}
    />
  );
}

function ZenHome({
  sentence,
  line,
  sites,
  asks,
  amber,
  projects,
  onShow,
  live,
  alternatives,
  nextStep,
  leaving,
  askHref,
  why,
  backHome,
  heldLine,
  priorityNotice,
  recommendation,
  showHref,
  revision,
  rotationAvailable
}: {
  sentence: string;
  line: string;
  /** Sites with a newer version, already built: each opens on its preview and Publish. */
  sites: SiteWaiting[];
  asks: DecisionCard[];
  amber: boolean;
  projects: ProjectSummary[];
  onShow: () => void;
  live: boolean;
  alternatives: RankedWork[];
  /** The host sorted out a next best step: its screen leads, and holds the other choices. */
  nextStep: boolean;
  /** How many steps can leave the list without the operator doing them. */
  leaving: number;
  /** Where the first request opens when it can't be answered on this home. */
  askHref: string | null;
  /** Why the next best step is next, in one sentence. */
  why?: string;
  backHome: boolean;
  heldLine: string;
  priorityNotice: string;
  recommendation?: RankedWork;
  showHref: string | null;
  revision?: string;
  rotationAvailable?: boolean;
}) {
  const overHttp = useOverHttp();
  // A site whose Publish was pressed here stays while the home is open, so what came of it is never lost under the press.
  const [pressed, setPressed] = useState<string[]>([]);
  const siteSlugs = [...new Set([...sites.map(({ project }) => project), ...pressed])];
  const [open, setOpen] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  // Back from an ask or from Start something: focus the sentence, so a screen reader hears where it landed.
  useEffect(() => {
    if (backHome) heading.current?.focus();
  }, [backHome]);
  const now = new Date();
  const finished = finishedLine(projects, lastLooked(now), now);
  // What Arcadia finished without the operator since they last looked, from the triage record.
  const handled = useHandled(lastLooked(now));
  const handledWords = handledLine(handled, now) ?? "";
  const asking = new Set([...asks.map((card) => card.project), ...projects.filter((project) => project.yourSteps?.length).map((project) => project.slug)]);
  const shown = open ? projects.find((project) => project.slug === open) : undefined;
  const canSpeak = speechAvailable();
  // The step this home names, under its project's logo. A card keeps its plain line: its own screen shows whose it is.
  const step = !!line && !!recommendation && recommendation.target.kind !== "card";
  const stepProject = step ? projects.find((project) => project.slug === recommendation.project) ?? null : null;
  const reason = recommendation && (why ?? recommendation.explanation);
  const tell = () => {
    const summary = tellMe({ sentence, line: [line, heldLine].filter(Boolean).join(" ") }, [finished, handledWords].filter(Boolean).join(" "));
    const words = live ? summary : `Saved status. ${summary}`;
    setSaid(words);
    // Reading aloud acknowledges nothing: only an explicit "Got it" does (Zen launchpad plan, zen-handoffs).
    if (canSpeak) void speak(words);
  };
  return (
    <section className="zen" aria-labelledby="zen-sentence" data-work-revision={revision}>
      <div className="panel zen-panel stack">
        {!live && <p className="t-small" role="status">Saved status. Refresh before acting on it.</p>}
        <h1 id="zen-sentence" className="t-display zen-sentence" ref={heading} tabIndex={-1}>
          {live && amber && (
            <span className="zen-amber" aria-hidden="true">
              ▲{" "}
            </span>
          )}
          {sentence}
        </h1>
        {step ? (
          <Scope kind="project" brand={stepProject?.brand ?? null} className="stack zen-step">
            <ProjectName project={stepProject} size="lg" />
            <p className="t-title">{line}</p>
            {reason && <p className="zen-line">{reason}</p>}
          </Scope>
        ) : line && <p className="zen-line">{line}</p>}
        {heldLine && <p className="t-small">{heldLine}</p>}
        {priorityNotice && <p className="t-small">{priorityNotice}</p>}
        {!step && reason && <p className="t-small">{reason}</p>}
        {rotationAvailable === false && <p className="t-small">{ROTATION_UNAVAILABLE}</p>}
        {finished && <p className="zen-line zen-finished">{finished}</p>}
        <HandledByItself handled={handled} now={now} className="t-small zen-handled" />
        <div className="stack zen-choices">
          {live && nextStep && <a className="btn btn-primary btn-large" href={href({ name: "next" })}>{recommendation ? "My next best step" : leaving > 0 ? "Shorten my list" : "See what's next"}</a>}
          {live && nextStep ? asks.length > 0 && (askHref ? <a className="btn btn-large zen-show" href={askHref}>Show me what's asked</a> : (
            <button type="button" className="btn btn-large zen-show" onClick={onShow}>Show me what's asked</button>
          )) : live && (showHref ? (
            <a className="btn btn-primary btn-large zen-show" href={showHref} onClick={(event) => {
              if (!homeReadsLive() && overHttp) event.preventDefault();
            }}>Show me</a>
          ) : asks.length > 0 && (
            <button type="button" className="btn btn-primary btn-large zen-show" onClick={onShow}>
              Show me
            </button>
          ))}
          <a className={`btn ${nextStep && asks.length > 0 ? "btn-quiet" : "btn-large"} zen-start${nextStep || amber || recommendation || sites.length > 0 ? "" : " btn-primary"}`} href={href({ name: "board", step: null, home: "start" })}>
            {hasKeptDraft(START_DRAFT) ? "Resume draft" : "Start something"}
          </a>
          <a className="btn btn-quiet" href={href({ name: "zen-talk" })}>Talk with Arcadia</a>
          <button type="button" className="btn btn-quiet zen-tell" onClick={tell}>Catch me up</button>
        </div>
        {said && <p className="t-small" role="status">{said}</p>}
        {live && alternatives.length > 0 && <details className="record">
          <summary>Other choices</summary>
          <ul>{alternatives.map((item) => <li key={priorityHref(item)}><a href={priorityHref(item)} onClick={(event) => {
            if (overHttp && !homeReadsLive()) event.preventDefault();
          }}>{zenWords(item.title, projects) ?? "Review this step"}</a></li>)}</ul>
        </details>}
      </div>
      <AgentsNow projects={projects} panel />
      {siteSlugs.map((slug) => (
        <SiteCard key={slug} slug={slug} name={zenProjectName(projects.find((project) => project.slug === slug), projects)}
          onPublish={() => setPressed((was) => (was.includes(slug) ? was : [...was, slug]))} />
      ))}
      {projects.length > 0 && (
        <div className="panel zen-panel">
          <ul className="zen-marks" aria-label="Projects">
            {projects.map((project) => {
              const needs = asking.has(project.slug);
              return (
                <li key={project.slug}>
                  <Scope kind="project" brand={project.brand}>
                    <button
                      type="button"
                      className="zen-mark"
                      aria-label={markName(project, needs, projects)}
                      aria-expanded={open === project.slug}
                      aria-controls="zen-said"
                      data-needs={needs ? "" : undefined}
                      onClick={() => setOpen(open === project.slug ? null : project.slug)}
                    >
                      <Mark brand={project.brand} size="lg" fallback={zenProjectName(project, projects)} project={project.slug} decorative />
                      <span className="zen-mark-glyph" aria-hidden="true">
                        {needs ? <span className="zen-amber">▲</span> : <StatusGlyph status={project.paused ? "idle" : project.health} size="sm" />}
                      </span>
                    </button>
                  </Scope>
                </li>
              );
            })}
          </ul>
          <p id="zen-said" className="zen-said" aria-live="polite">
            {shown ? markSaid(shown, projects) : ""}
          </p>
        </div>
      )}
      <ZenFoot />
    </section>
  );
}

/**
 * A Start the host refused (src/loop/momentum.ts applyMomentumAnswer leaves
 * the plan a draft): said in plain words, and held until the operator taps OK,
 * so nobody waits for work that never begins.
 */
export function ZenRefused({ card, choice, project, projects, onDone }: { card: DecisionCard; choice: ZenChoice; project: ProjectSummary | null; projects: ProjectSummary[]; onDone: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Never out of a message being written (the one calm screen keeps its box beside this).
    if (!(document.activeElement instanceof HTMLTextAreaElement)) heading.current?.focus();
  }, [card.id]);
  const where = project ? zenProjectName(project, projects) : "a project";
  return (
    <section className="zen zen-ask" aria-labelledby="zen-refused-sentence">
      <Scope kind="project" brand={project?.brand ?? null}>
        <div className="panel zen-panel stack">
          <p className="t-heading row zen-where">
            {project && <Mark brand={project.brand} size="md" fallback={where} project={project.slug} decorative />}
            <span>{where}</span>
          </p>
          <h1 id="zen-refused-sentence" className="t-title row" tabIndex={-1} ref={heading}>
            <StatusGlyph status="waiting" size="lg" />
            <span role="status">{zenResult(card, choice, project, projects)}</span>
          </h1>
          <button type="button" className="btn btn-primary btn-large" onClick={onDone}>
            OK
          </button>
        </div>
      </Scope>
    </section>
  );
}

/**
 * One ask (Zen design §4.3): the sentence, the four facts in small type, at
 * most two big buttons with the rest behind "Other choices", and the exact
 * words behind a closed "Exact words". An answer waits a few seconds with
 * Undo, exactly as in the full app (client/answerSoon.ts), then goes through
 * the same answerCard call.
 */
export function ZenAsk({
  card,
  left,
  project,
  projects,
  onBack,
  later = false,
  onRefused,
  onSent,
  onWhole
}: {
  card: DecisionCard;
  left: number;
  project: ProjectSummary | null;
  projects: ProjectSummary[];
  onBack: () => void;
  /** On the one calm screen (views/One.tsx) there is nowhere to go back to: "Not now" under the choices puts the ask off instead. */
  later?: boolean;
  /** A Start the host refused (answer.refused): Zen holds it on its own screen until the operator has heard it. */
  onRefused: (answered: DecisionCard, choice: ZenChoice) => void;
  onSent?: () => void;
  /** Where the whole request is, when not on the Focus Board (views/Ask.tsx opens it in place). */
  onWhole?: () => void;
}) {
  const source = useSource();
  const overHttp = useOverHttp();
  const bump = useBump();
  const heading = useRef<HTMLHeadingElement>(null);
  const soon = usePendingAnswer(card.id);
  const [others, setOthers] = useState(false);
  const [asking, setAsking] = useState<ZenChoice | null>(null);
  const [picked, setChosen] = useState<ZenChoice | null>(null);
  // The one calm screen can look at something else during the wait: coming back finds the answer and its Undo, not the question again.
  const waiting = later && soon ? soon.pending : null;
  const chosen = picked ?? (waiting && { optionId: waiting.optionId || null, label: waiting.label, consequence: waiting.consequence, suggested: false });
  const plainly = zenAskView(card, projects);
  // On the one calm screen a fact nobody knows, or only Arcadia needs, isn't worth a line.
  const view = later ? { ...plainly, facts: plainly.facts.filter((fact) => fact.value !== "Unknown" && fact.term !== "Time eligible for help") } : plainly;
  useEffect(() => {
    setOthers(false);
    setAsking(null);
    setChosen(null);
  }, [card.id]);
  // Each new ask, read-back and result takes focus, so the operator always hears what is in front of them.
  const confirming = asking !== null;
  const answered = chosen !== null;
  useEffect(() => {
    // Never out of a message being written (the one calm screen keeps its box beside the ask).
    const at = document.activeElement;
    if (at instanceof HTMLTextAreaElement) return;
    if (later && at && at !== document.body && !at.closest(".one-front")) return;
    heading.current?.focus();
  }, [card.id, confirming, answered, later]);
  const more = moreAfter(left);
  const where = project ? zenProjectName(project, projects) : "a project";
  const send = (choice: ZenChoice) => {
    const generation = homeReadGeneration();
    setAsking(null);
    setChosen(choice);
    const optionId = choice.optionId;
    answerSoon({ cardId: card.id, optionId: optionId ?? "", label: choice.label, consequence: choice.consequence }, async () => {
      if (overHttp && (!homeReadsLive() || generation !== homeReadGeneration())) throw new Error("Refresh before answering this request.");
      const answered = await source.answerCard(card.id, {
        optionId, note: optionId === null ? undefined : "Answered from the calm view", expectedRevision: card.selectionRevision
      });
      // Raised before the refetch, so the refusal is on screen before the card leaves the open list.
      if ((answered.answer?.refused?.length ?? 0) > 0) onRefused(answered, choice);
      onSent?.();
      bump();
      notifyWrote();
    });
  };
  const tap = (choice: ZenChoice) => {
    const safe = card.plain?.safe.optionId === choice.optionId;
    // An ask the full app keeps deliberate is read back before anything but its safe pick goes.
    if (view.confirm && !safe) setAsking(choice);
    else send(choice);
  };
  const lookCloser = () => {
    if (onWhole) return onWhole();
    window.location.hash = href({ name: "board", step: null, focus: { kind: "card", id: card.id } });
  };
  const top = (
    <div className="row">
      <button type="button" className="btn btn-quiet" onClick={onBack} aria-label="Back to calm">
        ‹ Back
      </button>
      <span className="grow" />
      {more && <span className="t-small zen-more">{more}</span>}
    </div>
  );
  const whereRow = (
    <p className="t-heading row zen-where">
      {project && <Mark brand={project.brand} size="md" fallback={where} project={project.slug} decorative />}
      <span>{where}</span>
    </p>
  );

  // The result stays until the next ask arrives: while the answer waits with Undo, while it sends, and once it is sent.
  if (chosen) {
    const result = zenResult(card, chosen, project, projects);
    // On the calm screen the operator closes the app on this: who has it now, and when they will hear back.
    const now = Date.now();
    const hear = later && soon?.kind !== "failed" ? hearBackAfterAnswer(card, chosen.optionId, project, card.answer ? Date.parse(card.answer.answeredAt) : now, now) : null;
    return (
      <section className="zen zen-ask" aria-labelledby="zen-ask-sentence">
        <Scope kind="project" brand={project?.brand ?? null}>
          <div className="panel zen-panel stack">
            {whereRow}
            <h1 id="zen-ask-sentence" className="t-title row" tabIndex={-1} ref={heading} aria-describedby={hear ? "zen-hear-back" : undefined}>
              <StatusGlyph status={soon?.kind === "failed" ? "failed" : "done"} size="lg" />
              <span role="status">{soon?.kind === "failed" ? "That didn't go through." : result}</span>
            </h1>
            {hear && (
              <p id="zen-hear-back" className="zen-line">
                {hear.who} {hear.when}
              </p>
            )}
            {soon?.kind === "waiting" && (
              <button type="button" className="btn btn-large" onClick={() => undoAnswer(card.id) && setChosen(null)}>
                Undo
              </button>
            )}
            {soon?.kind === "failed" && (
              <>
                <button type="button" className="btn btn-primary btn-large" onClick={() => void sendNow(card.id)}>
                  Try again
                </button>
                <button type="button" className="btn btn-large" onClick={() => undoAnswer(card.id) && setChosen(null)}>
                  Cancel
                </button>
              </>
            )}
          </div>
        </Scope>
      </section>
    );
  }

  if (asking) {
    return (
      <section className="zen zen-ask" aria-labelledby="zen-ask-sentence">
        <Scope kind="project" brand={project?.brand ?? null}>
          <div className="panel zen-panel stack">
            {whereRow}
            <h1 id="zen-ask-sentence" className="t-title" tabIndex={-1} ref={heading}>
              {asking.label}: {view.sentence.replace(/[.?!]*$/, "")}?
            </h1>
            <button type="button" className="btn btn-primary btn-large" onClick={() => send(asking)}>
              Yes, {asking.label.charAt(0).toLowerCase() + asking.label.slice(1)}
            </button>
            <button type="button" className="btn btn-large" onClick={() => setAsking(null)}>
              Cancel
            </button>
          </div>
        </Scope>
      </section>
    );
  }

  const list = others ? view.other : view.big;
  // By itself, a request has room to say what the suggested answer does.
  const suggested = onWhole ? view.big.find((choice) => choice.suggested) : undefined;
  const does = suggested ? zenWords(suggested.consequence, projects) : null;
  // A stopped task's first line only names its buttons: what the suggested one does says more.
  const line = card.kind === "failed" && does ? does : view.line;
  // A first line too long or too technical to show above is in here too.
  const rest = onWhole && !view.exact ? (view.line ? bodyRest(card.body) : card.body.trim()) : "";
  const othersButton = (
    <button type="button" className="btn btn-quiet zen-others" aria-expanded={others} onClick={() => setOthers(!others)}>
      {others ? "‹ The suggested choices" : "Other choices"}
    </button>
  );
  return (
    <section className="zen zen-ask" aria-labelledby="zen-ask-sentence">
      <Scope kind="project" brand={project?.brand ?? null}>
        <div className="panel zen-panel stack">
          {!later && top}
          {whereRow}
          <h1 id="zen-ask-sentence" className="t-title" ref={heading} tabIndex={-1}>
            {view.sentence}
          </h1>
          {line && <p className="zen-line">{line}</p>}
          {view.facts.length > 0 && (
            <dl className="plain-facts t-small">
              {view.facts.map((fact) => (
                <div key={fact.term} className="plain-fact">
                  <dt>{fact.term}</dt>
                  <dd>{fact.value}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="stack zen-choices">
            {list.map((choice, i) => (
              <button
                key={choice.optionId ?? "ok"}
                type="button"
                className={`btn btn-large btn-wrap${i === 0 && !others ? " btn-primary" : ""}`}
                onClick={() => tap(choice)}
              >
                {/* One run of words, so a long answer wraps as a sentence does. */}
                <span>
                  {choice.label}
                  {choice.suggested && !does && <span className="zen-suggests"> · Arcadia suggests this</span>}
                </span>
              </button>
            ))}
            {suggested && does && does !== line && !others && <p className="t-small zen-does">Arcadia suggests “{suggested.label}”. {does}</p>}
            {view.lookCloser && (
              <button type="button" className={`btn btn-large${view.big.length === 0 ? " btn-primary" : ""}`} onClick={lookCloser}>
                Look closer
              </button>
            )}
            {!later && view.lookCloser && view.big.length === 0 && (
              <button type="button" className="btn btn-large" onClick={onBack}>
                Not now
              </button>
            )}
          </div>
          {!later && view.other.length > 0 && othersButton}
          {later && (
            <div className="row one-quiet">
              {onWhole ? !view.lookCloser && (
                // The whole request holds the other choices too, each with what it does.
                <button type="button" className="btn btn-quiet" onClick={onWhole}>
                  {view.other.length > 0 ? "More choices" : "Read all of it"}
                </button>
              ) : view.other.length > 0 && othersButton}
              <button type="button" className="btn btn-quiet" onClick={onBack}>
                Not now
              </button>
            </div>
          )}
          {rest && (
            <details className="record zen-rest">
              <summary className="t-small">Details</summary>
              <Markdown text={rest} compact />
            </details>
          )}
          {view.exact && (
            <details className="record zen-exact">
              <summary className="t-small">Exact words</summary>
              <code className="plain-command t-small" tabIndex={0}>
                {view.exact}
              </code>
            </details>
          )}
        </div>
      </Scope>
    </section>
  );
}

type StartStep = { kind: "what" } | { kind: "where" } | { kind: "check" } | { kind: "sending" } | { kind: "sent"; waiting: boolean } | { kind: "failed"; reason: string };

/**
 * Start something (Zen design §4.4 to §4.7): what would you like done, which
 * project (only with two or more), a read-back, then sent. The words go to
 * the project's planner as a request for a draft; nothing starts until the
 * operator answers the draft's "Start it?" ask.
 */
function ZenStart({ projects, live, onDone }: { projects: ProjectSummary[]; live: boolean; onDone: () => void }) {
  const source = useSource();
  const overHttp = useOverHttp();
  const [step, setStep] = useState<StartStep>({ kind: "what" });
  // Kept on this device until the plan is asked for (client/keptWords.ts).
  const { text: words, setText: setWords, recovered, sending, done } = useKeptText(START_DRAFT);
  const [chosenSlug, setSlug] = useState<string | null>(null);
  const slug = chosenSlug ?? (projects.length === 1 ? projects[0].slug : null);
  const [rest, setRest] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [step.kind]);
  const ordered = suggestProjects(projects, words, lastProject());
  const project = projects.find((p) => p.slug === slug) ?? null;
  const name = zenProjectName(project, projects);
  const next = () => {
    if (!words.trim() || !live || projects.length === 0) return;
    setStep(projects.length > 1 ? { kind: "where" } : { kind: "check" });
  };
  const send = async () => {
    if (!project || !slug || !live || (overHttp && !homeReadsLive())) return;
    setStep({ kind: "sending" });
    try {
      sending(words);
      const how = await askForPlan(source, overHttp, slug, words);
      setWords("");
      setLastProject(slug);
      notifyWrote();
      setStep({ kind: "sent", waiting: how === "waiting" });
    } catch (error) {
      setStep({ kind: "failed", reason: error instanceof Error ? error.message : String(error) });
    } finally {
      done();
    }
  };
  const back = (
    <div className="row">
      <button
        type="button"
        className="btn btn-quiet"
        aria-label="Back"
        onClick={() => (step.kind === "what" ? onDone() : step.kind === "where" ? setStep({ kind: "what" }) : setStep(projects.length > 1 ? { kind: "where" } : { kind: "what" }))}
      >
        ‹ Back
      </button>
    </div>
  );

  if (live && projects.length === 0 && !words) {
    return (
      <section className="zen" aria-labelledby="zen-start">
        <div className="panel zen-panel stack">
          <h1 id="zen-start" className="t-title" ref={heading} tabIndex={-1}>
            There's no project to plan for yet.
          </h1>
          <p className="zen-line">Make one in the full view first.</p>
          <button type="button" className="btn btn-primary btn-large" onClick={onDone}>
            Back home
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="zen zen-start-flow" aria-labelledby="zen-start">
      <div className="panel zen-panel stack">
        {!live && <p className="t-small" role="status">Drafts stay here. Refresh before sending.</p>}
        {step.kind === "what" && (
          <form
            className="stack"
            data-keeps-draft=""
            onSubmit={(e) => {
              e.preventDefault();
              next();
            }}
          >
            {back}
            <h1 id="zen-start" className="t-title" ref={heading} tabIndex={-1}>
              <label htmlFor="zen-what">What would you like done?</label>
            </h1>
            <textarea id="zen-what" className="zen-what" rows={3} value={words} onChange={(e) => setWords(e.target.value)} maxLength={500} />
            {words.trim() && <p className="t-small">{recovered ? RECOVERED_WORDS : "Unsent draft"}</p>}
            <button type="submit" className="btn btn-primary btn-large" disabled={!words.trim() || !live || projects.length === 0}>
              Next
            </button>
          </form>
        )}
        {step.kind === "where" && (
          <>
            {back}
            <h1 id="zen-start" className="t-title" ref={heading} tabIndex={-1}>
              Which project is it for?
            </h1>
            <div className="stack zen-choices">
              {(rest ? ordered.slice(2) : ordered.slice(0, 2)).map((p, i) => (
                <Scope key={p.slug} kind="project" brand={p.brand}>
                  <button
                    type="button"
                    className={`btn btn-large${i === 0 && !rest ? " btn-primary" : ""}`}
                    onClick={() => {
                      setSlug(p.slug);
                      setStep({ kind: "check" });
                    }}
                  >
                    <Mark brand={p.brand} size="md" fallback={zenProjectName(p, projects)} project={p.slug} decorative /> {zenProjectName(p, projects)}
                    {i === 0 && !rest && <span className="zen-suggests"> · suggested</span>}
                  </button>
                </Scope>
              ))}
            </div>
            {ordered.length > 2 && (
              <button type="button" className="btn btn-quiet" aria-expanded={rest} onClick={() => setRest(!rest)}>
                {rest ? "‹ The suggested projects" : "Another project"}
              </button>
            )}
          </>
        )}
        {step.kind === "check" && (
          <>
            {back}
            <h1 id="zen-start" className="t-title" ref={heading} tabIndex={-1}>
              {planReadBack(name, words)}
            </h1>
            <p className="zen-line">Nothing starts until you say so.</p>
            <button type="button" className="btn btn-primary btn-large" disabled={!live || !project} onClick={() => void send()}>
              Yes, plan it
            </button>
            <button type="button" className="btn btn-large" onClick={onDone}>
              Cancel
            </button>
          </>
        )}
        {step.kind === "sending" && (
          <h1 id="zen-start" className="t-title" ref={heading} tabIndex={-1} aria-busy="true">
            Sending.
          </h1>
        )}
        {step.kind === "sent" && (
          <>
            <h1 id="zen-start" className="t-title row" ref={heading} tabIndex={-1}>
              <StatusGlyph status="done" size="lg" />
              <span>Sent.</span>
            </h1>
            <p className="zen-line">
              {step.waiting
                ? `Arcadia will plan it for ${name} when its planner is back. You'll see it here when it's ready.`
                : "Arcadia is planning it. You'll see it here when it's ready."}
            </p>
            <button type="button" className="btn btn-primary btn-large" onClick={onDone}>
              Back home
            </button>
          </>
        )}
        {step.kind === "failed" && (
          <>
            <h1 id="zen-start" className="t-title row" ref={heading} tabIndex={-1}>
              <StatusGlyph status="failed" size="lg" />
              <span>That didn't go through.</span>
            </h1>
            <p className="zen-line">Your draft is still here. Check whether it arrived before trying again.</p>
            <button type="button" className="btn btn-primary btn-large" disabled={!live || !project} onClick={() => void send()}>
              Try again
            </button>
            <button type="button" className="btn btn-large" onClick={onDone}>
              Back home
            </button>
          </>
        )}
      </div>
    </section>
  );
}

function ZenFoot() {
  return (
    <div className="zen-foot">
      <a className="btn btn-quiet" href={href({ name: "board", step: null, home: "full" })}>
        Full view
      </a>
    </div>
  );
}
