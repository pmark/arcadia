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
import type { About, DecisionCard, ProjectSummary } from "../contract/operator.ts";
import { answerSoon, sendNow, undoAnswer, usePendingAnswer } from "../client/answerSoon.ts";
import { catchUpProject } from "../client/catchUp.ts";
import { useCoordinatorStatus } from "../client/coordinator.ts";
import { notifyWrote, useBump, useOverHttp, useRead, useSource } from "../client/data.tsx";
import { homeReadGeneration, homeReadsLive, useHomeReadsLive, useHostReachable } from "../client/network.ts";
import { usePrFlow } from "../client/prFlow.ts";
import { href } from "../client/router.ts";
import { useTalk, useTurn } from "../client/talk.tsx";
import { AskBox } from "../components/AskBox.tsx";
import { CatchUpFab } from "../components/CatchUpFab.tsx";
import { Line } from "../components/Companion.tsx";
import { Mark } from "../components/Mark.tsx";
import { Markdown } from "../components/Markdown.tsx";
import { MergeDock } from "../components/MergeDock.tsx";
import { Scope } from "../components/Scope.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { priorityHref, useWorkPriority } from "../components/WorkPriority.tsx";
import type { Cause } from "../design/causes.ts";
import { askedPlainly, frontsOf, frontTitle, heldRows, pickFront, plainTitle, type Front, type HeldRow } from "./one.ts";
import { ZenAsk, ZenRefused } from "./Zen.tsx";
import type { ZenChoice } from "./zen.ts";

/** How many rows show before "Everything else". */
const ROWS = 6;
const LATER_KEY = "arcadia.one.later";

function loadLater(): ReadonlySet<string> {
  try {
    const kept = JSON.parse(sessionStorage.getItem(LATER_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(kept) ? kept.filter((key): key is string => typeof key === "string") : []);
  } catch {
    return new Set();
  }
}

export function One() {
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const cards = useRead("cards:open", (s) => s.cards({ open: true }));
  const priority = useWorkPriority();
  const { view: flow } = usePrFlow();
  const overHttp = useOverHttp();
  const connected = useHostReachable();
  const fresh = useHomeReadsLive();
  const live = !overHttp || (fresh && portfolio.state === "ready" && cards.state === "ready" && priority.state === "ready");
  const [showing, setShowing] = useState<string | null>(null);
  const [later, setLater] = useState<ReadonlySet<string>>(loadLater);
  const [refused, setRefused] = useState<{ card: DecisionCard; choice: ZenChoice } | null>(null);
  const [about, setAbout] = useState<{ slug: string; about: About; label: string } | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const p = portfolio.data;
  const open = cards.data;
  const ready = !!p && !!open && priority.state !== "reading";
  const { fronts, held } = ready ? frontsOf(open, priority.data ?? null, flow) : { fronts: [], held: [] };
  const front = pickFront(fronts, showing, later);
  const frontKey = front?.key ?? null;
  // Whatever is in front stays there while it still needs the operator, even when something more pressing arrives.
  useEffect(() => {
    if (ready) setShowing(frontKey);
  }, [ready, frontKey]);

  const keepLater = (next: ReadonlySet<string>) => {
    setLater(next);
    try {
      sessionStorage.setItem(LATER_KEY, JSON.stringify([...next]));
    } catch {
      // Storage off: it is put off while this page is open.
    }
  };
  const putOff = (key: string) => {
    keepLater(new Set([...later, key]));
    setShowing(null);
  };
  const bringForward = (key: string) => {
    keepLater(new Set([...later].filter((other) => other !== key)));
    setShowing(key);
    window.scrollTo({ top: 0 });
  };

  const projects = p?.projects ?? [];
  const projectOf = (slug: string | null) => projects.find((project) => project.slug === slug) ?? null;
  const rows = ready ? heldRows(p, open, fronts, front, held, Date.now()) : [];

  return (
    <div className="one">
      <div className="one-front stack">
        {refused ? (
          <ZenRefused card={refused.card} choice={refused.choice} project={projectOf(refused.card.project)} projects={projects} onDone={() => setRefused(null)} />
        ) : !ready ? (
          <Plain title={portfolio.state === "error" || cards.state === "error" || (overHttp && !connected) ? "Arcadia can't be reached right now." : "One moment."} busy />
        ) : !live ? (
          <Plain title={connected ? "Checking for current work." : "Arcadia can't be reached right now."} line={connected ? "" : "What you write is kept here until it can."} busy />
        ) : front ? (
          <InFront front={front} projects={projects} projectOf={projectOf} onLater={() => putOff(front.key)} onRefused={(card, choice) => setRefused({ card, choice })} />
        ) : (
          <Plain title={fronts.length > 0 ? "Nothing else needs you." : "Nothing needs you."} line={projects.length === 0 ? "No projects yet." : ""} />
        )}
        <Reply projects={projects} />
      </div>
      {rows.length > 0 && (
        <Holding
          rows={rows}
          projectOf={projectOf}
          onFront={bringForward}
          onTalk={(row) => {
            if (!row.project || !row.about) return;
            setAbout({ slug: row.project, about: row.about, label: row.title });
            box.current?.focus();
          }}
        />
      )}
      <Dock projects={projects} about={about} onClearAbout={() => setAbout(null)} field={box} />
      {/* The merge sheet, opened by the front's own link; its floating button stays off this screen. */}
      <MergeDock button={false} />
    </div>
  );
}

function Plain({ title, line = "", busy = false }: { title: string; line?: string; busy?: boolean }) {
  return (
    <section className="panel zen-panel stack" aria-busy={busy || undefined}>
      <h1 className="t-title zen-sentence">{title}</h1>
      {line && <p className="zen-line">{line}</p>}
    </section>
  );
}

function InFront({ front, projects, projectOf, onLater, onRefused }: { front: Front; projects: ProjectSummary[]; projectOf: (slug: string | null) => ProjectSummary | null; onLater: () => void; onRefused: (card: DecisionCard, choice: ZenChoice) => void }) {
  if (front.kind === "ask") {
    const card = askedPlainly(front.card);
    return <ZenAsk key={`${card.id}:${card.selectionRevision ?? ""}`} card={card} left={0} project={projectOf(card.project)} projects={projects} onBack={onLater} later onRefused={onRefused} />;
  }
  if (front.kind === "cause") return <OneCause key={front.key} cause={front.cause} projectOf={projectOf} onLater={onLater} />;
  const project = front.kind === "work" ? projectOf(front.work.project) : null;
  return (
    <Scope kind="project" brand={project?.brand ?? null}>
      <section className="panel zen-panel stack" aria-labelledby="one-front">
        {project && <Where project={project} />}
        <h1 id="one-front" className="t-title zen-sentence">
          {frontTitle(front)}
        </h1>
        <div className="stack zen-choices">
          <a className="btn btn-primary btn-large" href={front.kind === "work" ? priorityHref(front.work) : "#/merge"}>
            {front.kind === "work" ? "Open it" : "Look at it"}
          </a>
        </div>
        <div className="row one-quiet">
          <button type="button" className="btn btn-quiet" onClick={onLater}>
            Not now
          </button>
        </div>
      </section>
    </Scope>
  );
}

function Where({ project }: { project: ProjectSummary }) {
  return (
    <p className="t-heading row zen-where">
      <Mark brand={project.brand} size="md" fallback={project.title} decorative />
      <span>{project.title}</span>
    </p>
  );
}

/**
 * One cause behind several requests: where to deal with it, and one "It's
 * fixed" that gives each request its own answer for that. The requests it
 * answers are listed, so nothing is answered unseen. An answer that didn't
 * reach one of them says so, and trying again sends only what is left.
 */
export function OneCause({ cause, projectOf, onLater }: { cause: Cause; projectOf: (slug: string | null) => ProjectSummary | null; onLater: () => void }) {
  const source = useSource();
  const overHttp = useOverHttp();
  const bump = useBump();
  const key = `cause:${cause.id}`;
  const soon = usePendingAnswer(key);
  const count = cause.members.length;
  const fixed = () => {
    const generation = homeReadGeneration();
    // What the operator saw when they said so: a request that arrives later asks for itself.
    const members = cause.members;
    const through = new Set<string>();
    let first = true;
    answerSoon({ cardId: key, optionId: "fixed", label: "It's fixed", consequence: "" }, async () => {
      // A page that slept through the wait asks again rather than sending late; "Try again" is the operator saying so afresh.
      const slept = first && generation !== homeReadGeneration();
      first = false;
      if (overHttp && (!homeReadsLive() || slept)) throw new Error("Refresh before answering.");
      const results = await Promise.allSettled(
        members
          .filter(({ card }) => !through.has(card.id))
          .map(async ({ card, optionId }) => {
            await source.answerCard(card.id, { optionId, note: `${cause.title} The operator says it's fixed.`, expectedRevision: card.selectionRevision });
            through.add(card.id);
          })
      );
      bump();
      notifyWrote();
      const failed = results.find((result) => result.status === "rejected");
      if (failed) throw failed.reason instanceof Error ? failed.reason : new Error(String(failed.reason));
    });
  };
  const waiting = (
    <details className="record">
      <summary className="t-small">{count === 1 ? "One thing is waiting on this" : `${count} things are waiting on this`}</summary>
      <ul className="one-waiting t-small">
        {cause.members.map(({ card }) => (
          <li key={card.id}>
            {projectOf(card.project)?.title ?? card.project}: {plainTitle(card.title)}
          </li>
        ))}
      </ul>
    </details>
  );
  if (soon) {
    return (
      <section className="panel zen-panel stack" aria-labelledby="one-front">
        <h1 id="one-front" className="t-title row zen-sentence">
          <StatusGlyph status={soon.kind === "failed" ? "failed" : "done"} size="lg" />
          <span role="status">{soon.kind === "failed" ? "That didn't go through." : count === 1 ? "Good. Arcadia tries it again now." : "Good. Arcadia tries them all again now."}</span>
        </h1>
        {soon.kind === "waiting" && (
          <button type="button" className="btn btn-large" onClick={() => undoAnswer(key)}>
            Undo
          </button>
        )}
        {soon.kind === "failed" && (
          <>
            <button type="button" className="btn btn-primary btn-large" onClick={() => void sendNow(key)}>
              Try again
            </button>
            <button type="button" className="btn btn-large" onClick={() => undoAnswer(key)}>
              Cancel
            </button>
          </>
        )}
      </section>
    );
  }
  return (
    <section className="panel zen-panel stack" aria-labelledby="one-front">
      <h1 id="one-front" className="t-title zen-sentence">
        {cause.title}
      </h1>
      <p className="zen-line">{cause.body}</p>
      <div className="stack zen-choices">
        <a className="btn btn-primary btn-large" href={cause.link.url} target="_blank" rel="noreferrer">
          {cause.link.label}
        </a>
        <button type="button" className="btn btn-large" onClick={fixed}>
          It's fixed
        </button>
      </div>
      <div className="row one-quiet">
        <button type="button" className="btn btn-quiet" onClick={onLater}>
          Not now
        </button>
      </div>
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
function Reply({ projects }: { projects: ProjectSummary[] }) {
  const { pending } = useTalk();
  const going = projects.find((project) => pending[project.slug])?.slug ?? null;
  const [slug, setSlug] = useState<string | null>(null);
  useEffect(() => {
    if (going) setSlug(going);
  }, [going]);
  const at = going ?? slug;
  return at ? <Exchange key={at} slug={at} title={projects.find((project) => project.slug === at)?.title ?? at} onClose={() => setSlug(null)} /> : null;
}

function Exchange({ slug, title, onClose }: { slug: string; title: string; onClose: () => void }) {
  const thread = useRead(`one:${slug}`, (s) => s.conversation(slug));
  const people = useRead("personas", (s) => s.personas());
  const turn = useTurn(slug, thread.data);
  const words = () => undefined;
  const messages = thread.data ?? [];
  const last = messages.map((message) => message.from.kind).lastIndexOf("operator");
  const kept = turn || last < 0 ? [] : messages.slice(last);
  return (
    <section className="panel zen-panel stack" aria-label={`Your conversation about ${title}`}>
      <ol className="companion-thread">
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

function Dock({ projects, about, onClearAbout, field }: { projects: ProjectSummary[]; about: { slug: string; about: About; label: string } | null; onClearAbout: () => void; field: React.RefObject<HTMLTextAreaElement | null> }) {
  const coordinator = useCoordinatorStatus(useOverHttp());
  const people = useRead("personas", (s) => s.personas());
  const name = people.data?.find((person) => person.id === (coordinator.persona ?? "rowan"))?.name ?? "Arcadia";
  const [chosen, setChosen] = useState<string | null>(null);
  const titleOf = (slug: string) => projects.find((project) => project.slug === slug)?.title ?? slug;
  // The host works out which project a message is for. Only where it can't does the operator pick.
  const picks = !coordinator.route && !about && projects.length > 1;
  const fallback = projects.some((project) => project.slug === chosen) ? chosen : catchUpProject(null, projects);
  const slug = about ? about.slug : coordinator.route ? null : fallback;
  if (projects.length === 0) return null;
  return (
    <div className="one-dock">
      <div className="one-box">
        <CatchUpFab />
        <AskBox
          slug={slug}
          about={about?.about}
          aboutLabel={about?.label}
          onClearAbout={onClearAbout}
          onSent={onClearAbout}
          name={name}
          projectTitle={slug ? titleOf(slug) : undefined}
          titleOf={titleOf}
          field={field}
          rows={1}
          draftKey="one"
        />
        {picks && (
          <label className="t-small one-to">
            <span className="sr-only">Project to talk about</span>
            <select className="btn btn-quiet" value={slug ?? ""} onChange={(event) => setChosen(event.target.value)}>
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
