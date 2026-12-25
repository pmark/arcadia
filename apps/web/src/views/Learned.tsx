/**
 * What Arcadia has learned, where the operator can see it and change it
 * (design: Iris's "Learned", 2026-12-12):
 * - marks on a coordinator reply: ✦ for a learning saved or proposed this
 *   turn (Undo, scope, Keep or Not this), ↺ for the ones that shaped it;
 * - the Learned view of one Project (the room's Views menu);
 * - the portfolio's Learned view (#/learned).
 * One expanded thing at a time; rows are one line until opened. Never amber:
 * nothing here needs the operator.
 */
import { useEffect, useId, useState, type ReactNode } from "react";
import { inForce, isQuiet, scopeProject, scopeWords, type LearnedMark, type Learning, type LearningScope } from "../contract/learned.ts";
import { learnedChanged, useLearned } from "../client/learned.ts";
import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { Reading } from "../components/Reading.tsx";
import { coordinatorName } from "../contract/personaNames.ts";

/* ---------- Glyphs ---------- */

/** ✦ learned: a four-point spark in ink, not the accent. */
export function SparkGlyph({ size = "sm" }: { size?: "sm" | "md" }) {
  return (
    <svg className={`glyph sz-${size} learned-spark`} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 1.5 C8.6 5.4 10.6 7.4 14.5 8 C10.6 8.6 8.6 10.6 8 14.5 C7.4 10.6 5.4 8.6 1.5 8 C5.4 7.4 7.4 5.4 8 1.5 Z" fill="currentColor" />
    </svg>
  );
}

/** ↺ applied: a learning shaped this. */
export function AppliedGlyph() {
  return (
    <svg className="glyph sz-sm" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 8 A4.5 4.5 0 1 0 5 4.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M2.5 2.5 L5.3 4.7 L2.8 6.9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const KIND_WORD: Record<Learning["kind"], string> = { preference: "Preference", practice: "Practice", fact: "Fact", problem: "Problem with Arcadia" };

/** The kind, as a glyph in ink: preference ◐, practice ▸, fact ●, problem △. */
function KindGlyph({ kind }: { kind: Learning["kind"] }) {
  return (
    <svg className="glyph sz-sm learned-kind" viewBox="0 0 16 16" aria-hidden="true">
      {kind === "preference" && (
        <>
          <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8 2.5 A5.5 5.5 0 0 1 8 13.5 Z" fill="currentColor" />
        </>
      )}
      {kind === "practice" && <path d="M5 3 L12 8 L5 13 Z" fill="currentColor" />}
      {kind === "fact" && <circle cx="8" cy="8" r="4.5" fill="currentColor" />}
      {kind === "problem" && <path d="M8 2.5 L14 13 H2 Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />}
    </svg>
  );
}

/* ---------- Helpers ---------- */

const useTitles = () => {
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  return (slug: string) => portfolio.data?.projects.find((p) => p.slug === slug)?.title ?? slug;
};

const shortDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/** "Just PPN | Everywhere" for a Project learning; nothing for Arcadia's own. */
function ScopeSwitch({ learning, title, onChange, busy, viewing }: { learning: Learning; title: (slug: string) => string; onChange: (scope: LearningScope) => void; busy: boolean; viewing?: string }) {
  if (learning.scope === "arcadia") return null;
  const home = learning.source.ref.project;
  // A Project's own views offer only its own learnings' scope: one learned elsewhere is never pinned to that other Project from here.
  if (viewing !== undefined && home !== viewing) return null;
  const here: LearningScope = `project:${home}`;
  return (
    <div className="seg learned-scope" role="group" aria-label="Where it applies">
      <button type="button" className="seg-item" aria-pressed={learning.scope === here} aria-label={title(home).length > 12 ? `Just here, in ${title(home)}` : undefined} disabled={busy} onClick={() => learning.scope !== here && onChange(here)}>
        {/* A long name would wrap the switch on a phone; the accessible name keeps it. */}
        Just {title(home).length > 12 ? "here" : title(home)}
      </button>
      <button type="button" className="seg-item" aria-pressed={learning.scope === "everywhere"} disabled={busy} onClick={() => learning.scope !== "everywhere" && onChange("everywhere")}>
        Everywhere
      </button>
    </div>
  );
}

/** Runs one act, keeping its error in plain words beside the controls. */
function useAct(act: ReturnType<typeof useLearned>["act"]) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (input: Parameters<typeof act>[0]) => {
    setBusy(true);
    setError(null);
    act(input)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };
  return { busy, error, run };
}

/* ---------- S1 + S2: marks on a reply ---------- */

const proposedMissing = (marks: LearnedMark[], learnings: Learning[]) => marks.some((m) => m.change === "proposed" && !learnings.some((l) => l.id === m.id));

/**
 * Marks this page has already read again for. A mark is one change to one
 * learning (noted, proposed, changed, forgotten, applied), so a new reply's
 * marks always bring a read, and a mark seen again (remount, scrolling back)
 * doesn't. Calls on one page coalesce into one read (client/learned.ts).
 */
const seenMarks = new Set<string>();
const SEEN_MAX = 500;
const markKey = (m: LearnedMark) => `${m.id}\u0000${m.change}\u0000${m.text}\u0000${m.scope}`;
/** True when a reply carries a mark this page hasn't read again for yet. */
export function refreshFor(marks: LearnedMark[]): boolean {
  const fresh = marks.map(markKey).filter((k) => !seenMarks.has(k));
  if (seenMarks.size + fresh.length > SEEN_MAX) seenMarks.clear();
  for (const k of fresh) seenMarks.add(k);
  return fresh.length > 0;
}

/** The ✦ and ↺ marks a reply carries, each opening in place. */
export function LearnedMarks({ marks, slug }: { marks: LearnedMark[]; slug: string }) {
  const { view, state, act } = useLearned(slug);
  // A reply's marks change what's learned: the tab, the chip and the portfolio read again (once per mark, coalesced).
  useEffect(() => {
    if (refreshFor(marks)) learnedChanged();
  }, [marks]);
  const title = useTitles();
  const [open, setOpen] = useState<string | null>(null);
  const { busy, error, run } = useAct(act);
  const missing = state === "ready" && proposedMissing(marks, view?.learnings ?? []);
  const unread = state === "error" ? "Couldn't read what's been learned; try again in a moment." : state === "off" ? "Learning is off on this host." : missing ? "This proposal is no longer here; it may have been answered elsewhere." : null;
  const now = (id: string) => view?.learnings.find((l) => l.id === id);
  const saved = marks.filter((m) => m.change !== "applied" && m.change !== "proposed");
  const proposed = marks.filter((m) => m.change === "proposed");
  const applied = marks.filter((m) => m.change === "applied");
  const base = useId();

  return (
    <div className="learned-marks stack">
      {proposed.map((m) => {
        const l = now(m.id);
        if (l && l.state !== "proposed") {
          // Answered: it folds into a mark.
          const kept = inForce(l);
          return (
            <span key={m.id} className="learned-mark" role="note" aria-label={`${kept ? "Kept" : "Not kept"}: ${l.text}`}>
              <SparkGlyph />
              <span aria-hidden="true">{kept ? `Kept ${l.scope === "everywhere" ? "everywhere" : `for ${scopeWords(l.scope, title)}`}` : "Not kept"}</span>
            </span>
          );
        }
        const more = open === `p-${m.id}`;
        return (
          <div key={m.id} className="learned-proposal stack">
            <p className="learned-ask">
              <SparkGlyph /> Keep this? “{m.text}”
            </p>
            {more && l && (
              <>
                <ScopeSwitch learning={l} title={title} busy={busy} viewing={slug} onChange={(scope) => run({ id: l.id, act: "rescope", scope })} />
                <SourceLine learning={l} title={title} />
              </>
            )}
            <div className="row learned-actions">
              <button type="button" className="btn btn-primary" disabled={busy || !l} onClick={() => run({ id: m.id, act: "keep" })}>
                Keep
              </button>
              <button type="button" className="btn" disabled={busy || !l} onClick={() => run({ id: m.id, act: "decline" })}>
                Not this
              </button>
              <button type="button" className="btn btn-quiet" aria-expanded={more} onClick={() => setOpen(more ? null : `p-${m.id}`)}>
                {more ? "Less" : "More"}
              </button>
            </div>
          </div>
        );
      })}
      {(saved.length > 0 || applied.length > 0) && (
        <div className="row learned-mark-row">
          {saved.map((m) => {
            const l = now(m.id);
            const gone = l?.state === "retired";
            const where = l ? scopeWords(l.scope, title) : scopeWords(m.scope, title);
            const word = m.change === "forgotten" ? "Forgotten" : m.change === "changed" ? "Changed" : gone ? "Undone" : `Noted ${where === "everywhere" ? "everywhere" : `for ${where}`}`;
            const id = `${base}-${m.id}`;
            const isOpen = open === m.id;
            return (
              <span key={m.id} className="learned-mark-wrap">
                <button type="button" className="learned-mark" aria-expanded={isOpen} aria-controls={id} aria-label={`${word}: ${m.text}`} onClick={() => setOpen(isOpen ? null : m.id)}>
                  <SparkGlyph />
                  <span aria-hidden="true">{word}</span>
                </button>
                {isOpen && (
                  <span id={id} className="learned-detail stack">
                    <q>{l?.text ?? m.text}</q>
                    {l && !gone && <ScopeSwitch learning={l} title={title} busy={busy} viewing={slug} onChange={(scope) => run({ id: l.id, act: "rescope", scope })} />}
                    <span className="row learned-actions">
                      {l && !gone && m.change !== "forgotten" && (
                        <button type="button" className="btn" disabled={busy} onClick={() => run({ id: l.id, act: "forget" })}>
                          Undo
                        </button>
                      )}
                      {l && gone && (
                        <button type="button" className="btn" disabled={busy} onClick={() => run({ id: l.id, act: "restore" })}>
                          Restore
                        </button>
                      )}
                      <a className="btn btn-quiet" href={href({ name: "project", slug, tab: "learned", sheet: null })}>
                        Open in Learned
                      </a>
                    </span>
                  </span>
                )}
              </span>
            );
          })}
          {applied.length > 0 && (
            <span className="learned-mark-wrap">
              <button
                type="button"
                className="learned-mark"
                aria-expanded={open === "applied"}
                aria-label={`${applied.length} ${applied.length === 1 ? "learning" : "learnings"} shaped this reply`}
                title="What shaped this reply"
                onClick={() => setOpen(open === "applied" ? null : "applied")}
              >
                <AppliedGlyph />
                <span aria-hidden="true">{applied.length}</span>
              </button>
              {open === "applied" && (
                <span className="learned-detail stack">
                  {applied.map((m) => (
                    <span key={m.id} className="row learned-applied-line">
                      <AppliedGlyph />
                      <span>{m.text}</span>
                    </span>
                  ))}
                  <a className="btn btn-quiet" href={href({ name: "project", slug, tab: "learned", sheet: null })}>
                    Open in Learned
                  </a>
                </span>
              )}
            </span>
          )}
        </div>
      )}
      {(error ?? (proposed.length > 0 && unread)) && (
        <p className="t-small learned-error" role="alert">
          {error ?? unread}
        </p>
      )}
    </div>
  );
}

/* ---------- S4 + S5: the Learned views ---------- */

function SourceLine({ learning: l, title }: { learning: Learning; title: (slug: string) => string }) {
  const who = l.source.by === "operator" ? "You" : l.source.by === "rowan" ? coordinatorName() : l.source.by === "imported" ? "Imported" : l.source.by.replace(/^worker:/, "").replace(/^\w/, (c) => c.toUpperCase());
  const how = l.source.how === "asked" ? "asked" : l.source.how === "noticed" ? "noticed" : "brought in";
  const place = l.source.ref.importedFrom ? `from ${l.source.ref.importedFrom}` : `in ${title(l.source.ref.project)}`;
  const task = l.followUp?.taskId ?? l.source.ref.taskId;
  const taskProject = l.followUp?.project ?? l.source.ref.project;
  return (
    <p className="t-small learned-source">
      {who} {how} {place}, {shortDay(l.source.at)}
      {l.source.quote ? <>: “{l.source.quote}”</> : null}
      {l.source.evidence?.length ? <> · {l.source.evidence.join(" · ")}</> : null}
      {task ? (
        <>
          {" "}
          · <a href={href({ name: "project", slug: taskProject, tab: "map", sheet: { kind: "task", id: task } })}>{l.followUp ? "its task" : "the task"}</a>
        </>
      ) : null}
      {l.source.ref.pr ? (
        <>
          {" "}
          · <a href={l.source.ref.pr} target="_blank" rel="noreferrer">the PR</a>
        </>
      ) : null}
    </p>
  );
}

function UseLine({ learning: l }: { learning: Learning }) {
  if (l.use.count === 0) return <p className="t-small learned-use">Not used yet</p>;
  return (
    <p className="t-small learned-use">
      <AppliedGlyph /> Used {l.use.count} {l.use.count === 1 ? "time" : "times"}
      {l.use.lastAt ? <> · last {shortDay(l.use.lastAt)}</> : null}
    </p>
  );
}

/** One learning: a line until opened, then its words (editable), source, use, scope and what can be done. */
function LearningRow({ learning: l, open, onToggle, act, title, readOnly, slug }: { learning: Learning; open: boolean; onToggle: () => void; act: ReturnType<typeof useLearned>["act"]; title: (slug: string) => string; readOnly?: string; slug?: string }) {
  const { busy, error, run } = useAct(act);
  const [text, setText] = useState(l.text);
  const id = useId();
  const doubted = l.state === "doubted";
  const label = `${KIND_WORD[l.kind]}: ${l.text}${doubted ? ", doubted (?)" : ""}${l.use.count ? `, used ${l.use.count} ${l.use.count === 1 ? "time" : "times"}` : ""}`;
  return (
    <li className="learned-row-wrap" data-open={open || undefined}>
      <button type="button" className="learned-row" aria-expanded={open} aria-controls={id} aria-label={label} onClick={onToggle}>
        <KindGlyph kind={l.kind} />
        <span className="learned-text" aria-hidden="true">
          {l.text}
        </span>
        <span className="learned-count" aria-hidden="true">
          {doubted && <span className="learned-doubt">?</span>}
          {l.state === "proposed" ? <SparkGlyph /> : l.use.count > 0 ? (
            <>
              <AppliedGlyph />
              {l.use.count}
            </>
          ) : null}
        </span>
      </button>
      {open && (
        <div id={id} className="learned-open stack">
          {readOnly ? (
            <p>{l.text}</p>
          ) : (
            <label className="stack">
              <span className="sr-only">Its words</span>
              <textarea className="learned-edit" rows={3} maxLength={300} value={text} disabled={busy || l.state === "retired"} onChange={(e) => setText(e.target.value)} />
            </label>
          )}
          <p className="t-small learned-kindline">
            <KindGlyph kind={l.kind} /> {KIND_WORD[l.kind]}
            {l.state === "retired" ? ` · ${l.retiredWhy === "forgotten" ? "Forgotten" : l.retiredWhy === "declined" ? "Not kept" : l.retiredWhy === "replaced" ? "Replaced" : "Lapsed"}` : ""}
            {doubted ? " · Doubted: there's evidence against it" : ""}
          </p>
          <SourceLine learning={l} title={title} />
          <UseLine learning={l} />
          {readOnly ? (
            <p className="t-small">{readOnly}</p>
          ) : (
            <>
              {l.state !== "retired" && <ScopeSwitch learning={l} title={title} busy={busy} viewing={slug} onChange={(scope) => run({ id: l.id, act: "rescope", scope })} />}
              <div className="row learned-actions">
                {l.state === "proposed" && (
                  <>
                    <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run({ id: l.id, act: "keep" })}>
                      Keep
                    </button>
                    <button type="button" className="btn" disabled={busy} onClick={() => run({ id: l.id, act: "decline" })}>
                      Not this
                    </button>
                  </>
                )}
                {l.state !== "retired" && text.trim() && text.trim() !== l.text && (
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run({ id: l.id, act: "edit", text })}>
                    Save
                  </button>
                )}
                {inForce(l) && (
                  <button type="button" className="btn" disabled={busy} onClick={() => run({ id: l.id, act: "forget" })}>
                    Forget
                  </button>
                )}
                {l.state === "retired" && (
                  <button type="button" className="btn" disabled={busy} onClick={() => run({ id: l.id, act: "restore" })}>
                    Restore
                  </button>
                )}
              </div>
            </>
          )}
          {l.history.length > 1 && (
            <details className="learned-history">
              <summary className="t-small">History ({l.history.length})</summary>
              <ul className="t-small">
                {l.history.map((h, i) => (
                  <li key={i}>
                    {shortDay(h.at)} · {h.change}
                    {h.before ? ` (was “${h.before}”)` : ""}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {error && (
            <p className="t-small learned-error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

/** A collapsible section header with a count; empty sections are not drawn. */
function Section({ title, count, startOpen, children }: { title: string; count: number; startOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(!!startOpen);
  const id = useId();
  if (count === 0) return null;
  return (
    <section className="learned-section">
      <h2 className="learned-section-head">
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <span className="grow">{title}</span>
          <span className="learned-section-count">{count}</span>
          <svg className="glyph sz-sm learned-chevron" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M5 3 L11 8 L5 13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </h2>
      {open && (
        <ul id={id} className="learned-rows" role="list">
          {children}
        </ul>
      )}
    </section>
  );
}

const byUse = (a: Learning, b: Learning) => (b.use.lastAt ?? b.source.at).localeCompare(a.use.lastAt ?? a.source.at);

/** The Learned view of one Project: what applies there, in sections. */
export function LearnedList({ slug }: { slug: string }) {
  const { view, state, act } = useLearned(slug);
  const title = useTitles();
  const [open, setOpen] = useState<string | null>(null);
  if (state === "off") return <p className="panel learned-empty">Learning is off on this host.</p>;
  if (!view) return state === "error" ? <p className="panel learned-empty" role="alert">Couldn't read what's been learned. It tries again when something changes.</p> : <Reading what="what's been learned" />;
  const now = new Date();
  const mine = view.learnings.filter((l) => l.scope !== "everywhere");
  // What waits here: proposals for this Project, and those noticed here for everywhere.
  const toConfirm = view.learnings.filter((l) => l.state === "proposed" && (l.scope !== "everywhere" || l.source.ref.project === slug));
  const inUse = mine.filter((l) => inForce(l) && !isQuiet(l, now)).sort(byUse);
  const everywhere = view.learnings.filter((l) => l.scope === "everywhere" && inForce(l));
  const quiet = mine.filter((l) => isQuiet(l, now));
  const retired = mine.filter((l) => l.state === "retired");
  const row = (l: Learning, readOnly?: string) => (
    <LearningRow key={`${l.id}:${l.text}`} learning={l} open={open === l.id} onToggle={() => setOpen(open === l.id ? null : l.id)} act={act} title={title} readOnly={readOnly} slug={slug} />
  );
  if (toConfirm.length + inUse.length + everywhere.length + quiet.length + retired.length === 0) {
    return <p className="panel learned-empty">Nothing learned here yet. Say “remember…” and {coordinatorName()} keeps it.</p>;
  }
  return (
    <div className="learned stack" aria-label={`Learned in ${title(slug)}`}>
      <Section title="To confirm" count={toConfirm.length} startOpen>
        {toConfirm.map((l) => row(l))}
      </Section>
      <Section title="In use" count={inUse.length} startOpen>
        {inUse.map((l) => row(l))}
      </Section>
      <Section title="Everywhere" count={everywhere.length}>
        {everywhere.map((l) => row(l, "Applies in every project. Change it in Learned for the portfolio."))}
        <li>
          <a className="btn btn-quiet" href="#/learned">
            Learned for the portfolio
          </a>
        </li>
      </Section>
      <Section title="Quiet" count={quiet.length}>
        {quiet.map((l) => row(l))}
      </Section>
      <Section title="Retired" count={retired.length}>
        {retired.map((l) => row(l))}
      </Section>
    </div>
  );
}

/** Learned across the portfolio: what waits, what applies everywhere, each Project, and Arcadia's own problems. */
export function LearnedPortfolio() {
  const { view, state, act } = useLearned();
  const title = useTitles();
  const [open, setOpen] = useState<string | null>(null);
  const week = Date.now() - 7 * 86_400_000;
  if (state === "off" || (state === "error" && !view))
    return (
      <div className="learned-page stack">
        <header className="row learned-page-head panel">
          <h1 className="t-title grow">Learned</h1>
        </header>
        <p className="panel learned-empty" role={state === "error" ? "alert" : undefined}>
          {state === "off" ? "Learning is off on this host." : "Couldn't read what's been learned. It tries again when something changes."}
        </p>
      </div>
    );
  if (!view) return <Reading what="what's been learned" />;
  const all = view.learnings;
  const live = all.filter((l) => l.state !== "retired");
  const newThisWeek = all.filter((l) => inForce(l) && Date.parse(l.source.at) >= week).length;
  const usedThisWeek = all.filter((l) => l.use.lastAt && Date.parse(l.use.lastAt) >= week).length;
  const toConfirm = live.filter((l) => l.state === "proposed");
  const everywhere = live.filter((l) => l.scope === "everywhere" && l.state !== "proposed");
  const problems = live.filter((l) => l.scope === "arcadia" && l.state !== "proposed");
  const projects = [...new Set(live.map((l) => scopeProject(l.scope)).filter((s): s is string => !!s))].sort((a, b) => title(a).localeCompare(title(b)));
  const row = (l: Learning) => <LearningRow key={`${l.id}:${l.text}`} learning={l} open={open === l.id} onToggle={() => setOpen(open === l.id ? null : l.id)} act={act} title={title} />;
  const summary = [newThisWeek ? `${newThisWeek} learned` : "", usedThisWeek ? `${usedThisWeek} used` : ""].filter(Boolean).join(", ");
  return (
    <div className="learned-page stack">
      <header className="row learned-page-head panel">
        <h1 className="t-title grow">Learned</h1>
        {summary && (
          <span className="learned-week">
            <span className="sr-only">This week: {summary}</span>
            <span aria-hidden="true">This week</span>
            {newThisWeek > 0 && (
              <span aria-hidden="true">
                <SparkGlyph /> {newThisWeek}
              </span>
            )}
            {usedThisWeek > 0 && (
              <span aria-hidden="true">
                <AppliedGlyph /> {usedThisWeek}
              </span>
            )}
          </span>
        )}
      </header>
      {live.length === 0 ? (
        <p className="panel learned-empty">Nothing learned yet. In any project, say “remember…” and {coordinatorName()} keeps it.</p>
      ) : (
        <div className="panel learned stack">
          <Section title="To confirm" count={toConfirm.length} startOpen>
            {toConfirm.map(row)}
          </Section>
          <Section title="Everywhere" count={everywhere.length} startOpen={toConfirm.length === 0}>
            {everywhere.map(row)}
          </Section>
          {projects.map((slug) => {
            const here = live.filter((l) => l.scope === `project:${slug}` && l.state !== "proposed");
            return (
              <Section key={slug} title={title(slug)} count={here.length}>
                {here.sort(byUse).map(row)}
                <li>
                  <a className="btn btn-quiet" href={href({ name: "project", slug, tab: "learned", sheet: null })}>
                    Open in {title(slug)}
                  </a>
                </li>
              </Section>
            );
          })}
          <Section title="Arcadia itself" count={problems.length}>
            {problems.map(row)}
          </Section>
        </div>
      )}
    </div>
  );
}

/** How many learnings apply here, for the room's memory chip; null when the host keeps none. */
export function useLearnedCount(slug: string): { count: number; toConfirm: number } | null {
  const { view } = useLearned(slug);
  if (!view) return null;
  return { count: view.learnings.filter(inForce).length, toConfirm: view.learnings.filter((l) => l.state === "proposed" && (l.scope !== "everywhere" || l.source.ref.project === slug)).length };
}
