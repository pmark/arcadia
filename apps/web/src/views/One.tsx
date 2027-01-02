/**
 * The one calm screen (behind `?one=1`, client/oneScreen.ts): the place an
 * operator can stay. One thing in front, finished where it stands, or
 * "Nothing needs you"; everything else Arcadia is holding in one list; and
 * one box for anything they want to say.
 *
 * A view only: every answer is the existing answerCard call with the same
 * Undo wait, revision check and confirmation as Zen, and every message goes
 * through the existing composer. What it shows, and in which order, is
 * decided in views/one.ts.
 */
import { useEffect, useRef, useState } from "react";
import { ProtectFocusButton } from "../components/ProtectFocusButton.tsx";
import type { About, Board, BoardStep, DecisionCard, ProjectSummary } from "../contract/operator.ts";
import { answerSoon, sendNow, undoAnswer, usePendingAnswer } from "../client/answerSoon.ts";
import { catchUpProject } from "../client/catchUp.ts";
import { PassingIdea } from "../components/PassingIdea.tsx";
import { useCoordinatorStatus } from "../client/coordinator.ts";
import { notifyWrote, useBump, useOverHttp, useRead, useSource, type Read } from "../client/data.tsx";
import { homeReadGeneration, homeReadsLive } from "../client/network.ts";
import { href } from "../client/router.ts";
import { useTalk, useTurn } from "../client/talk.tsx";
import { AskBox } from "../components/AskBox.tsx";
import { TalkDoor } from "../components/TalkDoor.tsx";
import { useUi } from "../client/ui.ts";
import { Line, TALK_DRAFT } from "../components/Companion.tsx";
import { Failed } from "../components/Reading.tsx";
import { Mark } from "../components/Mark.tsx";
import { Markdown } from "../components/Markdown.tsx";
import { MERGE_HASH, MergeDock } from "../components/MergeDock.tsx";
import { Scope } from "../components/Scope.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { priorityHref } from "../components/WorkPriority.tsx";
import { siteHref } from "../client/siteWaiting.ts";
import type { Cause } from "../design/causes.ts";
import { keepDraft, handWords, keptDraft } from "../client/keptWords.ts";
import { threadKey } from "../contract/threads.ts";
import {
  arrivals,
  askedPlainly,
  frontProject,
  frontTitle,
  frontUrgent,
  heldRows,
  inPlainWords,
  pickFront,
  plainTitle,
  requestKeys,
  restWords,
  SITE_WORDS,
  urgentWords,
  WAITING_BELOW,
  WAITING_BELOW_LINE,
  waitingWords,
  type Front,
  type HeldRow
} from "./one.ts";
import { useLater, useOneFacts } from "./oneFacts.ts";
import { ZenAsk, ZenRefused } from "./Zen.tsx";
import { InlinePreparedStep } from "./StepSheet.tsx";
import { ZEN_UNCHECKED, type ZenChoice } from "./zen.ts";

/** How many rows show before "Everything else". */
const ROWS = 6;
const ABOUT_KEY = "arcadia.one.about";
/** Words whose subject went away, and where the operator has chosen to send them instead. */
const ASTRAY_KEY = "arcadia.one.astray";

interface Subject {
  slug: string;
  about: About;
  label: string;
}

/**
 * What the box is about, kept so a refresh never sends those words somewhere
 * else. Each tab keeps its own (sessionStorage, which a reload keeps); the
 * device keeps the last one too, for an app opened afresh. The words live
 * under their subject's own key (draftKeyOf), so two tabs about different
 * things never trade words, and a subject read back always finds its own.
 */
function loadSubject(): Subject | null {
  const read = (storage: () => Storage) => {
    try {
      const kept = JSON.parse(storage().getItem(ABOUT_KEY) ?? "null") as Subject | null;
      return kept && typeof kept.slug === "string" && typeof kept.label === "string" && !!kept.about && typeof kept.about.kind === "string" ? kept : null;
    } catch {
      return null;
    }
  };
  try {
    // This tab said "about nothing" last: that stands, whatever another tab chose since.
    if (sessionStorage.getItem(ABOUT_KEY) === "none") return null;
  } catch {
    // No tab store: the device's choice is all there is.
  }
  return read(() => sessionStorage) ?? read(() => localStorage);
}

function saveSubject(about: Subject | null): void {
  for (const storage of [() => sessionStorage, () => localStorage]) {
    try {
      if (about) storage().setItem(ABOUT_KEY, JSON.stringify(about));
      else if (storage() === sessionStorage) storage().setItem(ABOUT_KEY, "none");
      else storage().removeItem(ABOUT_KEY);
    } catch {
      // Storage off: it lasts while this page is open.
    }
  }
}

/** Words whose subject is gone: what it was called, and the Project the operator chose for them, none yet. */
export interface Astray {
  label: string;
  to: string | null;
}

function loadAstray(): Astray | null {
  try {
    const kept = JSON.parse(localStorage.getItem(ASTRAY_KEY) ?? "null") as Astray | null;
    return kept && typeof kept.label === "string" && (kept.to === null || typeof kept.to === "string") ? kept : null;
  } catch {
    return null;
  }
}

function saveAstray(astray: Astray | null): void {
  try {
    if (astray) localStorage.setItem(ASTRAY_KEY, JSON.stringify(astray));
    else localStorage.removeItem(ASTRAY_KEY);
  } catch {
    // Storage off: it lasts while this page is open.
  }
}

/**
 * Whether what the box is about is no longer there: its Project, or the
 * request, task or step in it. A read not in yet, or one that failed, never
 * says "gone": only a read that came back without it does.
 */
export function useSubjectGone(about: Subject | null, projects: readonly ProjectSummary[] | null, board: Read<Board>): boolean {
  const slug = about?.slug ?? null;
  const kind = about?.about.kind ?? null;
  const cards = useRead(`one:about-cards:${kind === "card" && slug ? slug : "-"}`, (s) => (kind === "card" && slug ? s.cards({ project: slug }) : Promise.resolve(null)));
  const project = useRead(`project:${kind === "task" && slug ? slug : "-"}`, (s) => (kind === "task" && slug ? s.project(slug) : Promise.resolve(null)));
  if (!about || !projects) return false;
  const home = projects.find((one) => one.slug === about.slug);
  if (!home) return true;
  const what = about.about;
  if (what.kind === "task" && [...(home.activeTasks ?? []), ...(home.recentTasks ?? [])].some((task) => task.id === what.id)) return false;
  if (what.kind === "card") return cards.state === "ready" && !!cards.data && !cards.data.some((card) => card.id === what.id);
  if (what.kind === "task") return project.state === "ready" && !!project.data && !project.data.tasks.some((task) => task.id === what.id);
  if (what.kind === "step") return board.state === "ready" && !board.data.steps.some((step) => step.code === what.code);
  // A thread of the operator's own is kept by the host for as long as its Project.
  return false;
}

/** Where the box's words are kept: one place per subject. */
export const draftKeyOf = (about: Subject | null): string => (about ? `one:${about.slug}:${threadKey(about.about)}` : TALK_DRAFT);

/**
 * The operator moves the box to another subject: the words they have
 * written go with it, after any words already kept there, so nothing is
 * replaced or left behind.
 */
function carryWords(from: Subject | null, to: Subject | null, words: string): void {
  const a = draftKeyOf(from);
  const b = draftKeyOf(to);
  if (a === b || !words.trim()) return;
  const there = keptDraft(b);
  handWords(b, there.trim() && there !== words ? `${there}\n\n${words}` : words);
  keepDraft(a, "");
}

/** Set once this device's words are kept by subject (before, every subject shared the key "one"). */
const BY_SUBJECT = "arcadia.one.drafts-by-subject";

/**
 * The first time this build opens on a device, words an older build kept
 * under "one" while the box was about something move to that subject's key,
 * so an app update never hides a half-written message.
 */
function adoptOlderDraft(about: Subject | null): void {
  try {
    if (localStorage.getItem(BY_SUBJECT)) return;
    localStorage.setItem(BY_SUBJECT, "1");
  } catch {
    return;
  }
  if (about) carryWords(null, about, keptDraft(draftKeyOf(null)));
}

function startingSubject(): Subject | null {
  const about = loadSubject();
  adoptOlderDraft(about);
  return about;
}

/** `start` is what the rover world was asked to open; `onWorld` goes back to it (views/World.tsx). */
export function One({ start = null, onWorld, recap }: { start?: string | null; onWorld?: () => void; recap?: React.ReactNode } = {}) {
  const facts = useOneFacts();
  const { portfolio, cards, priority, flowAnswer, sitesAnswer, overHttp, connected, live, ready, unchecked, fronts: rankedFronts, held: rankedHeld } = facts;
  const board = useRead("board", (s) => s.board());
  const [showing, setShowing] = useState<string | null>(start);
  const [openedStep, setOpenedStep] = useState<string | null>(null);
  const [settledStep, setSettledStep] = useState<string | null>(null);
  const [later, keepLater] = useLater(facts, settledStep);
  const [refused, setRefused] = useState<{ card: DecisionCard; choice: ZenChoice } | null>(null);
  const [about, setAboutNow] = useState<Subject | null>(startingSubject);
  const box = useRef<HTMLTextAreaElement>(null);
  const { boxes } = useTalk();
  const talking = useUi().talk;
  const aboutNow = useRef(about);
  aboutNow.current = about;
  /** A new subject for the box: its words go along (carryWords), then the box reads them under the new key. */
  const setAbout = (next: Subject | null | ((now: Subject | null) => Subject | null)) => {
    const was = aboutNow.current;
    const to = typeof next === "function" ? next(was) : next;
    if (to === was) return;
    // The box may not be drawn yet: its words are still where they were kept.
    // Words being written in the open conversation stay there.
    if (was || !talking) {
      carryWords(was, to, box.current?.value ?? keptDraft(draftKeyOf(was)));
      boxes.move(draftKeyOf(was), draftKeyOf(to));
    }
    aboutNow.current = to;
    saveSubject(to);
    setAboutNow(to);
  };
  /** The box's subject went away: its words stay in the box, and nothing goes until the operator says where. */
  const [astray, setAstrayNow] = useState<Astray | null>(loadAstray);
  const setAstray = (next: Astray | null) => {
    saveAstray(next);
    setAstrayNow(next);
  };
  const gone = useSubjectGone(about, ready ? portfolio.data?.projects ?? null : null, board);
  useEffect(() => {
    if (!gone || !about) return;
    setAstray({ label: about.label, to: null });
    setAbout(null);
    // Only a subject found gone moves the words, once.
  }, [gone]);
  /** What was there when the operator began writing; null while they aren't. Anything newer waits beside the box. */
  const [known, setKnown] = useState<ReadonlySet<string> | null>(null);
  // "Say anything" in the rover world leads straight to the box.
  const says = useRef(!!onWorld && start === null && window.location.hash !== MERGE_HASH);
  useEffect(() => {
    if (!says.current || !box.current) return;
    says.current = false;
    // Not when the operator moved on while the box was still coming.
    if (!document.activeElement?.matches("a, button, input, select, summary, textarea")) box.current.focus();
  });
  /** The Project last written to: its exchange shows until Done, also when the words were only stored. */
  const [sentTo, setSentTo] = useState<string | null>(null);

  const p = portfolio.data;
  const open = cards.data;
  const allKeys = requestKeys(rankedFronts, rankedHeld);
  const keysNow = useRef(allKeys);
  keysNow.current = allKeys;
  const readyNow = useRef(ready);
  readyNow.current = ready;
  /** The box is in use with words in it, or speech is being heard (AskBox onWriting). */
  const [docked, setDocked] = useState(false);
  /** Words typed into a message in front (a prepared step's), while it has the cursor. */
  const [typingInFront, setTypingInFront] = useState(false);
  const writingNow = docked || typingInFront;
  useEffect(() => {
    setKnown((was) => (writingNow ? was ?? new Set(readyNow.current ? keysNow.current : []) : null));
  }, [writingNow]);
  const showWaiting = () => setKnown((was) => (was ? new Set(keysNow.current) : was));
  const shown = arrivals(rankedFronts, rankedHeld, known);
  const { held } = shown;
  const fronts = shown.fronts.filter((item) => item.key !== settledStep);
  const waiting = [...shown.waiting, ...shown.waitingHeld.map((card): Front => ({ kind: "ask", key: `card:${card.id}`, card }))];
  const urgent = waiting.find((item) => frontUrgent(item, priority.data ?? null, Date.now())) ?? null;
  const stillRanked = rankedFronts.some((item) => item.key === settledStep);
  useEffect(() => {
    if (settledStep && ready && priority.state === "ready" && !stillRanked) setSettledStep(null);
  }, [priority.state, ready, stillRanked, settledStep]);
  // Finished changes are read apart from the rest: what the rover world asked to open waits until they have been read,
  // also through a failed read, rather than giving way to another request it would then stay on.
  const waitsForFlow = start === "merge" && showing === start && flowAnswer !== "ready" && !fronts.some(({ key }) => key === start);
  // A step or other work comes from the priority read, and waits for that one in the same way.
  const waitsForWork = start !== null && start !== "merge" && !/^(card|cause|site):/.test(start) && showing === start && priority.state !== "ready" && !fronts.some(({ key }) => key === start);
  // So does a site's new version.
  const waitsForSite = !!start?.startsWith("site:") && showing === start && sitesAnswer === "reading";
  const settled = ready && !waitsForFlow && !waitsForWork && !waitsForSite;
  const front = settled ? pickFront(fronts, showing, later) : null;
  const frontKey = front?.key ?? null;
  // Whatever is in front stays there while it still needs the operator, even when something more pressing arrives.
  useEffect(() => {
    if (settled) setShowing(frontKey);
  }, [settled, frontKey]);
  // Focus follows the operator's own move to the next thing, never an arrival while they are elsewhere on the page.
  // Coming in from the rover world is such a move.
  const moved = useRef(start !== null);
  const before = useRef<string | null>(null);
  const boardReading = front?.kind === "work" && front.work.target.kind === "step" && board.state === "reading";
  useEffect(() => {
    if (!settled || boardReading) return;
    const left = before.current !== null && document.activeElement === document.body;
    if (before.current !== frontKey && !(document.activeElement instanceof HTMLTextAreaElement) && (moved.current || left)) document.querySelector<HTMLElement>(".one-front h1")?.focus();
    moved.current = false;
    before.current = frontKey;
  }, [settled, frontKey, boardReading]);
  const putOff = (key: string) => {
    keepLater(new Set([...later, key]));
    moved.current = true;
    setShowing(null);
  };
  const bringForward = (key: string) => {
    setOpenedStep(null);
    keepLater(new Set([...later].filter((other) => other !== key)));
    moved.current = true;
    setShowing(key);
    window.scrollTo({ top: 0 });
  };

  const projects = p?.projects ?? [];
  const projectOf = (slug: string | null) => projects.find((project) => project.slug === slug) ?? null;
  const listedFront = openedStep ? fronts.find((item) => item.key === `step:${openedStep}`) ?? null : front;
  const rows = ready && p && open ? heldRows(p, open, fronts, listedFront, held, Date.now()) : [];
  const preparedBoard = board.data?.preparedSteps ? board.data : null;
  const prepared = front?.kind === "work" && front.work.target.kind === "step" && board.state === "ready"
    ? preparedBoard?.steps.find((step) => step.code === front.work.target.id && step.kind === "you" && !step.doneAt && !step.parked)
    : undefined;
  const closeStep = () => {
    setOpenedStep(null);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(".one-front h1")?.focus());
  };
  const stepSaved = (step: BoardStep) => {
    setSettledStep(step.doneAt || step.parked ? `step:${step.code}` : null);
    if (!step.doneAt && !step.parked) setShowing(`step:${step.code}`);
  };

  return (
    <div className="one">
      <div
        className="one-front stack"
        onInput={(event) => {
          if (event.target instanceof HTMLTextAreaElement) setTypingInFront(true);
        }}
        onBlur={(event) => {
          if (event.target instanceof HTMLTextAreaElement) setTypingInFront(false);
        }}
      >
        {onWorld && (
          <button type="button" className="btn one-back" onClick={onWorld}>
            Back to the rovers
          </button>
        )}
        {openedStep && preparedBoard ? (
          <InlinePreparedStep key={openedStep} code={openedStep} board={preparedBoard} live={live && board.state === "ready"} canAsk={preparedBoard.steps.some((step) => step.code === openedStep && !!projectOf(step.project))} onSaved={stepSaved} onClose={closeStep} />
        ) : refused ? (
          <ZenRefused card={refused.card} choice={refused.choice} project={projectOf(refused.card.project)} projects={projects} onDone={() => setRefused(null)} />
        ) : !ready ? (
          <Plain title={overHttp && !connected ? "Arcadia can't be reached right now." : portfolio.state === "error" || cards.state === "error" ? ZEN_UNCHECKED : "One moment."} busy />
        ) : !live ? (
          <Plain title={connected ? "Checking for current work." : "Arcadia can't be reached right now."} line={connected ? "" : "What you write is kept here until it can."} busy />
        ) : boardReading ? (
          <Plain title="One moment." busy />
        ) : front ? (
          <InFront front={front} projects={projects} projectOf={projectOf} onOpenStep={prepared ? () => setOpenedStep(prepared.code) : undefined} onLater={() => putOff(front.key)} onRefused={(card, choice) => setRefused({ card, choice })} />
        ) : waitsForFlow && flowAnswer === "failed" ? (
          <Plain title={ZEN_UNCHECKED} line="Your finished changes show here once Arcadia can read them." busy />
        ) : waitsForWork ? (
          <Plain title={ZEN_UNCHECKED} line="What you opened shows here once Arcadia can read it." busy />
        ) : flowAnswer === "reading" ? (
          <Plain title="One moment." busy />
        ) : waiting.length > 0 && !unchecked ? (
          <Plain title={WAITING_BELOW} line={WAITING_BELOW_LINE} />
        ) : (
          <Plain title={restWords(p!, fronts.length, held.length, unchecked)} line={projects.length === 0 ? "No projects yet." : unchecked ? "Something may need you." : ""} />
        )}
        <Reply projects={projects} slug={sentTo} onSlug={setSentTo} />
      </div>
      {/* Opened from the rovers on one request, that request is all there is. */}
      {rows.length > 0 && !(onWorld && start !== null) && (
        <Holding
          rows={rows}
          projectOf={projectOf}
          onFront={bringForward}
          onTalk={(row) => {
            if (!row.project || !row.about) return;
            setAstray(null);
            setAbout({ slug: row.project, about: row.about, label: row.title });
            box.current?.focus();
          }}
        />
      )}
      <Dock
        recap={recap}
        fromRovers={!!onWorld}
        onSent={(to) => {
          setSentTo(to);
          setAstray(null);
        }}
        projects={projects}
        about={about}
        astray={astray}
        onAstrayTo={(to) => setAstray(astray && { ...astray, to })}
        onClearAbout={(sent) => setAbout((now) => (now === sent ? null : now))}
        field={box}
        onWriting={setDocked}
        waiting={waiting.length}
        urgent={urgent ? inPlainWords(frontTitle(urgent), projects, "Something needs you").title : null}
        onShowWaiting={() => {
          showWaiting();
          window.scrollTo({ top: 0 });
        }}
      />
      {/* The merge sheet, opened by the front's own link; its floating button stays off this screen. */}
      <PassingIdea project={projects.find(({ slug }) => slug === catchUpProject(front ? frontProject(front) : null, projects))} />
      <MergeDock button={false} />
    </div>
  );
}

function Plain({ title, line = "", busy = false }: { title: string; line?: string; busy?: boolean }) {
  return (
    <section className="panel zen-panel stack" aria-busy={busy || undefined}>
      <h1 className="t-title zen-sentence" tabIndex={-1}>{title}</h1>
      {line && <p className="zen-line">{line}</p>}
    </section>
  );
}

function InFront({ front, projects, projectOf, onOpenStep, onLater, onRefused }: { front: Front; projects: ProjectSummary[]; projectOf: (slug: string | null) => ProjectSummary | null; onOpenStep?: () => void; onLater: () => void; onRefused: (card: DecisionCard, choice: ZenChoice) => void }) {
  if (front.kind === "ask") {
    const card = askedPlainly(front.card);
    return <ZenAsk key={`${card.id}:${card.selectionRevision ?? ""}`} card={card} left={0} project={projectOf(card.project)} projects={projects} onBack={onLater} later onRefused={onRefused} />;
  }
  if (front.kind === "cause") return <OneCause key={front.key} cause={front.cause} projects={projects} projectOf={projectOf} onLater={onLater} />;
  const project = projectOf(frontProject(front));
  const { title, exact } = inPlainWords(frontTitle(front), projects, front.kind === "work" ? "There's work ready to review." : front.kind === "site" ? SITE_WORDS : "Something needs setting up.");
  // A step or task in front can be protected; a request or a merge is answered, not focused on.
  const target = front.kind === "work" ? front.work.target : null;
  const protectable = front.kind === "work" && target && target.kind !== "card" ? { kind: target.kind, id: target.id, project: front.work.project } : null;
  return (
    <Scope kind="project" brand={project?.brand ?? null}>
      <section className="panel zen-panel stack" aria-labelledby="one-front">
        {project && <Where project={project} />}
        <h1 id="one-front" className="t-title zen-sentence" tabIndex={-1}>
          {title}
        </h1>
        <div className="stack zen-choices">
          {onOpenStep ? <button type="button" className="btn btn-primary btn-large" onClick={onOpenStep}>Open it</button> : <a className="btn btn-primary btn-large" href={front.kind === "work" ? priorityHref(front.work) : front.kind === "fix" ? cardHref(front.card.id) : front.kind === "site" ? siteHref(front.site.project) : "#/merge"}>
            {front.kind === "work" ? "Open it" : front.kind === "fix" ? "Fix it" : "Look at it"}
          </a>}
        </div>
        {(!onOpenStep || protectable) && (
          <div className="row one-quiet">
            {protectable && (
              // The whole app becomes the protected view until the operator ends it (App.tsx, views/ProtectedFocus.tsx).
              <ProtectFocusButton quiet target={{ kind: protectable.kind, id: protectable.id, project: protectable.project, title }} />
            )}
            {!onOpenStep && (
              <button type="button" className="btn btn-quiet" onClick={onLater}>
                Not now
              </button>
            )}
          </div>
        )}
        {exact && <Exact words={exact} />}
      </section>
    </Scope>
  );
}

/** The technical words behind a plain title, closed until asked for. */
function Exact({ words }: { words: string }) {
  return (
    <details className="record zen-exact">
      <summary className="t-small">Exact words</summary>
      <code className="plain-command t-small" tabIndex={0}>
        {words}
      </code>
    </details>
  );
}

const cardHref = (id: string) => href({ name: "board", step: null, focus: { kind: "card", id } });

function Where({ project }: { project: ProjectSummary }) {
  return (
    <p className="t-heading row zen-where">
      <Mark brand={project.brand} size="md" fallback={project.title} decorative />
      <span>{project.title}</span>
    </p>
  );
}

const answeredAs = (card: DecisionCard) => `${card.id}:${card.selectionRevision ?? ""}`;

/**
 * One cause behind several requests: where to deal with it, and one "It's
 * fixed" that gives each request its own answer for that. The requests it
 * answers are listed, so nothing is answered unseen. An answer that didn't
 * reach one of them says so, and trying again answers what is still open then,
 * shown on screen.
 */
export function OneCause({ cause: whole, projects, projectOf, onLater, inList = false }: { /** One row of a longer list: it has a heading of its own level and no panel. */ inList?: boolean; cause: Cause; projects: ProjectSummary[]; projectOf: (slug: string | null) => ProjectSummary | null; /** Left out where it was put off already. */ onLater?: () => void }) {
  const Heading = inList ? "h3" : "h1";
  const panel = inList ? "stack" : "panel zen-panel stack";
  const source = useSource();
  const overHttp = useOverHttp();
  const bump = useBump();
  // What already took its answer never asks again, though the next read hasn't dropped it yet.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const left = whole.members.filter(({ card }) => !answered.has(answeredAs(card)));
  const over = left.length === 0;
  const cause = over ? whole : { ...whole, members: left };
  const key = `cause:${cause.id}`;
  const soon = usePendingAnswer(key);
  const listed = soon && soon.kind !== "failed" ? cause.members.filter(({ card }) => soon.pending.members?.includes(card.id)) : cause.members;
  const count = listed.length;
  const kind = soon?.kind ?? null;
  const was = useRef(kind);
  // Its own steps are heard: the result with its Undo, and the question again after Undo.
  useEffect(() => {
    if (was.current !== kind && !(document.activeElement instanceof HTMLTextAreaElement)) document.getElementById("one-front")?.focus();
    was.current = kind;
  }, [kind]);
  const fixed = () => {
    const generation = homeReadGeneration();
    // What the operator saw when they said so: a request that arrives later asks for itself.
    const members = cause.members;
    return answerSoon({ cardId: key, optionId: "fixed", label: "It's fixed", consequence: "", members: members.map(({ card }) => card.id) }, async () => {
      // A page that slept through the wait asks again rather than sending late.
      if (overHttp && (!homeReadsLive() || generation !== homeReadGeneration())) throw new Error("Refresh before answering.");
      const results = await Promise.allSettled(
        members.map(({ card, optionId }) => source.answerCard(card.id, { optionId, note: "The operator says GitHub billing is fixed.", expectedRevision: card.selectionRevision }))
      );
      setAnswered((before) => new Set([...before, ...members.filter((_, i) => results[i].status === "fulfilled").map(({ card }) => answeredAs(card))]));
      bump();
      notifyWrote();
      const failed = results.find((result) => result.status === "rejected");
      if (failed) throw failed.reason instanceof Error ? failed.reason : new Error(String(failed.reason));
    });
  };
  const waiting = (
    <details className="record" open>
      <summary className="t-small">{count === 1 ? "One thing is waiting on this" : `${count} things are waiting on this`}</summary>
      <ul className="one-waiting t-small">
        {listed.map(({ card }) => (
          <li key={card.id}>
            <a href={cardHref(card.id)}>
              {projectOf(card.project)?.title ?? "A project"}: {inPlainWords(plainTitle(card.title), projects, "a piece of work").title}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
  if (soon || over) {
    return (
      <section className={panel} aria-labelledby="one-front">
        <Heading id="one-front" className="t-title row zen-sentence" tabIndex={-1}>
          <StatusGlyph status={soon?.kind === "failed" ? "failed" : "done"} size="lg" />
          <span role="status">{soon?.kind === "failed" ? "That didn't go through." : count === 1 ? "Good. Arcadia tries it again now." : "Good. Arcadia tries them all again now."}</span>
        </Heading>
        {soon?.kind === "waiting" && (
          <button type="button" className="btn btn-large" onClick={() => undoAnswer(key)}>
            Undo
          </button>
        )}
        {soon?.kind === "failed" && (
          <>
            <button
              type="button"
              className="btn btn-primary btn-large"
              onClick={() => {
                if (fixed()) void sendNow(key);
              }}
            >
              Try again
            </button>
            <button type="button" className="btn btn-large" onClick={() => undoAnswer(key)}>
              Cancel
            </button>
          </>
        )}
        {soon && waiting}
      </section>
    );
  }
  return (
    <section className={panel} aria-labelledby="one-front">
      {/* In a list, the row it opens from has said the title. */}
      {inList ? <p id="one-front" tabIndex={-1}>{cause.body}</p> : <>
        <h1 id="one-front" className="t-title zen-sentence" tabIndex={-1}>
          {cause.title}
        </h1>
        <p className="zen-line">{cause.body}</p>
      </>}
      <div className="stack zen-choices">
        <a className="btn btn-primary btn-large" href={cause.link.url} target="_blank" rel="noreferrer">
          {cause.link.label}
        </a>
        <button type="button" className="btn btn-large" onClick={fixed}>
          It's fixed
        </button>
      </div>
      {onLater && (
        <div className="row one-quiet">
          <button type="button" className="btn btn-quiet" onClick={onLater}>
            Not now
          </button>
        </div>
      )}
      {waiting}
    </section>
  );
}

function Holding({ rows, projectOf, onFront, onTalk }: { rows: HeldRow[]; projectOf: (slug: string | null) => ProjectSummary | null; onFront: (key: string) => void; onTalk: (row: HeldRow) => void }) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, ROWS);
  return (
    <section className="panel one-held" aria-label="Everything else Arcadia is holding">
      <ul>
        {shown.map((row) => {
          const project = projectOf(row.project);
          const open = openKey === row.key;
          return (
            <li key={row.key} data-open={open ? "" : undefined}>
              <button type="button" className="one-row" aria-expanded={row.front ? undefined : open} onClick={() => (row.front ? onFront(row.front) : setOpenKey(open ? null : row.key))}>
                <StatusGlyph status={row.status} size="md" />
                <span className="one-row-words">
                  <span className="t-heading">{row.title}</span>
                  {project && <span className="t-small">{project.title}</span>}
                </span>
                <span className="t-small one-glance">{row.glance}</span>
              </button>
              {open && (
                <div className="one-said">
                  {row.said.map((line) => (
                    <p key={line}>{line}</p>
                  ))}
                  {row.exact && <Exact words={row.exact} />}
                  {row.card && (
                    <a className="btn btn-quiet" href={cardHref(row.card)}>
                      Look closer
                    </a>
                  )}
                  {row.about && (
                    <button type="button" className="btn btn-quiet" onClick={() => onTalk(row)}>
                      Talk about this
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {rows.length > ROWS && (
        <button type="button" className="btn btn-quiet one-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show less" : `${rows.length - ROWS} more`}
        </button>
      )}
    </section>
  );
}

/** The newest exchange, answered here: the operator never leaves to read a reply. */
export function Reply({ projects, slug, onSlug, still = false }: { projects: ProjectSummary[]; slug: string | null; onSlug: (slug: string | null) => void; /** It is already in view, so the page stays where it is. */ still?: boolean }) {
  const { pending, error } = useTalk();
  const going = projects.find((project) => pending[project.slug])?.slug ?? null;
  useEffect(() => {
    if (going) onSlug(going);
  }, [going, onSlug]);
  const at = going ?? slug;
  if (!at) return error ? <Failed error={error.error} /> : null;
  return (
    <>
      <Exchange key={at} slug={at} title={projects.find((project) => project.slug === at)?.title ?? at} still={still} onClose={() => onSlug(null)} />
      {error && <Failed error={error.error} />}
    </>
  );
}

function Exchange({ slug, title, still, onClose }: { slug: string; title: string; still: boolean; onClose: () => void }) {
  const thread = useRead(`one:${slug}`, (s) => s.conversation(slug));
  const people = useRead("personas", (s) => s.personas());
  const turn = useTurn(slug, thread.data);
  const words = () => undefined;
  const messages = thread.data ?? [];
  const last = messages.map((message) => message.from.kind).lastIndexOf("operator");
  const kept = turn || last < 0 ? [] : messages.slice(last);
  // Each message sent is brought into view once, clear of the box; the reply grows below it without moving the page.
  const section = useRef<HTMLElement>(null);
  const saidId = turn ? turn.said?.id : kept[0]?.id;
  useEffect(() => {
    // Newer browsers answer with a promise, which an effect must not return.
    if (!still) void section.current?.scrollIntoView?.({ block: "start" });
  }, [saidId, still]);
  return (
    <section ref={section} className="panel zen-panel stack one-exchange" aria-label={`Your conversation about ${title}`}>
      <ol className="companion-thread">
        {turn && !turn.said && turn.words && (
          <li className="companion-line" data-from="operator">
            <div className="companion-bubble">{turn.words}</div>
          </li>
        )}
        {turn?.said && <Line message={turn.said} people={people.data ?? []} cardTitle={words} />}
        {turn?.reply && <Line message={turn.reply} people={people.data ?? []} cardTitle={words} />}
        {turn && !turn.reply && (
          <li className="companion-line" data-from="persona" aria-busy="true">
            {turn.text ? (
              <div className="companion-bubble">
                <Markdown text={turn.text} compact />
              </div>
            ) : (
              <StatusGlyph status="working" size="md" label="Thinking" />
            )}
          </li>
        )}
        {kept.map((message) => (
          <Line key={message.id} message={message} people={people.data ?? []} cardTitle={words} />
        ))}
      </ol>
      {!turn && (
        <div className="row">
          <a className="btn btn-quiet" href={href({ name: "project", slug, tab: "map", sheet: null })}>
            {title}
          </a>
          <span className="grow" />
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Done
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * The box, and beside it (above, in the page's flow, never laid over the
 * words) what waits while the operator writes: a small count, and a warning
 * only for an urgent request. Neither takes focus or moves the box.
 */
function Dock({
  recap,
  fromRovers,
  projects,
  about,
  astray,
  onAstrayTo,
  onClearAbout,
  onSent,
  field,
  onWriting,
  waiting,
  urgent,
  onShowWaiting
}: {
  recap?: React.ReactNode;
  fromRovers: boolean;
  projects: ProjectSummary[];
  onSent: (slug: string) => void;
  about: Subject | null;
  astray: Astray | null;
  onAstrayTo: (slug: string | null) => void;
  onClearAbout: (subject: Subject | null) => void;
  field: React.RefObject<HTMLTextAreaElement | null>;
  onWriting: (writing: boolean) => void;
  waiting: number;
  urgent: string | null;
  onShowWaiting: () => void;
}) {
  const coordinator = useCoordinatorStatus(useOverHttp());
  const people = useRead("personas", (s) => s.personas());
  const name = fromRovers ? "Arcadia" : people.data?.find((person) => person.id === (coordinator.persona ?? "rowan"))?.name ?? "Arcadia";
  const [chosen, setChosen] = useState<string | null>(null);
  const titleOf = (slug: string) => projects.find((project) => project.slug === slug)?.title ?? slug;
  // The host works out which project a message is for. Only where it can't does the operator pick.
  // Words whose subject is gone are asked about, wherever the host could otherwise work it out.
  const to = astray && projects.some((project) => project.slug === astray.to) ? astray.to : null;
  const projectChoices = fromRovers && !about && !astray ? projects : undefined;
  const picks = !!astray || (!projectChoices && !coordinator.route && !about && projects.length > 1);
  const fallback = projects.some((project) => project.slug === chosen) ? chosen : catchUpProject(null, projects);
  const slug = astray ? to : about ? about.slug : projectChoices || coordinator.route ? null : fallback;
  const talking = useUi().talk;
  if (projects.length === 0) return null;
  return (
    <div className="one-dock">
      {waiting > 0 && (
        <div className="one-waiting-new row" data-urgent={urgent ? "" : undefined}>
          {urgent && (
            <p className="t-small one-urgent" role="status">
              <StatusGlyph status="attention" size="sm" /> {urgentWords(urgent)}
            </p>
          )}
          <button type="button" className="btn btn-quiet t-small one-new-count" onClick={onShowWaiting} aria-label={`${waitingWords(waiting)}. Show ${waiting === 1 ? "it" : "them"}; your message stays.`}>
            {waitingWords(waiting)}
          </button>
        </div>
      )}
      {astray && (
        <p className="t-small one-astray" role="status">
          {`“${astray.label}” isn't there any more, so nothing was sent. Your words are kept. Choose where they go.`}
        </p>
      )}
      <div className="one-box">
        {recap}
        <a className="btn btn-quiet" href={href({ name: "next" })}>Next best step</a>
        <TalkDoor>Talk</TalkDoor>
        {/* The open conversation has the one composer; these words are kept meanwhile. */}
        {!talking && <AskBox
          shared
          slug={slug}
          about={about?.about}
          aboutLabel={about?.label}
          onClearAbout={() => onClearAbout(about)}
          // Runs once the reply is in: a newer subject, or a second message already begun about this one, stays.
          onSent={(to) => {
            onSent(to);
            if (!(field.current?.value ?? keptDraft(draftKeyOf(about))).trim()) onClearAbout(about);
          }}
          name={name}
          projectTitle={slug ? titleOf(slug) : undefined}
          titleOf={titleOf}
          field={field}
          rows={1}
          placeholder="Say anything"
          draftKey={draftKeyOf(about)}
          onWriting={onWriting}
          mustPick={!!astray && !to}
          projectChoices={projectChoices}
          label={projectChoices ? "Message Arcadia" : undefined}
        />}
        {picks && !talking && (
          <label className="t-small one-to">
            <span className="sr-only">{astray ? "Where these words go" : "Project to talk about"}</span>
            <select className="btn btn-quiet" value={slug ?? ""} onChange={(event) => (astray ? onAstrayTo(event.target.value || null) : setChosen(event.target.value))}>
              {astray && !to && <option value="">Choose a project</option>}
              {projects.map((project) => (
                <option key={project.slug} value={project.slug}>
                  {project.title}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </div>
  );
}
