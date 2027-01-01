/**
 * A Project's shared draft, live (contract/drafts.ts): one evolving Design and
 * the draft Plan its steps make, the same in the conversation, Plans and Docs,
 * whoever adds to it (the operator here, Rowan in the conversation, a coding
 * agent's CLI).
 *
 * - Live and calm: new items appear where they belong, marked fresh for a
 *   moment and said once by the polite announcer. Nothing scrolls, nothing
 *   takes focus, and an edit in progress keeps its words.
 * - Asked once: a quiet hint until something meaningful is kept; then one
 *   question, Keep or Don't keep, remembered for the Project on every
 *   surface. Only this question (or Sharing) turns keeping on: an answer to
 *   anything else is never taken as a yes.
 * - In place: correct (Edit), exclude (Remove) and revoke (Sharing) on the
 *   item or the panel itself. A conflict shows on its item with both values.
 * - Why: the one exchange an item came from, read on demand, the operator's
 *   own words apart from what others said, and evidence apart from both.
 * - No Start: readiness is a quiet line. A draft starts, approves and asks
 *   nothing; Plans' own Start stays the only way in.
 */
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { draftReadiness, type DraftItem, type DraftItemKind, type DraftOp, type DraftView, type DraftWhy } from "../contract/drafts.ts";
import { draftClient, DraftWriteError, recordDrawn, useLiveDraft, type DraftLink } from "../client/drafts.ts";
import { useOverHttp } from "../client/data.tsx";
import { useAnnouncer } from "../client/announcer.tsx";
import { coordinatorName } from "../contract/personaNames.ts";

export type DraftPlace = "conversation" | "plans" | "docs";

const ADDABLE: { kind: DraftItemKind; word: string }[] = [
  { kind: "choice", word: "Choice" },
  { kind: "constraint", word: "Constraint" },
  { kind: "suggestion", word: "Suggestion" },
  { kind: "step", word: "Step" }
];

const GROUPS: { kind: DraftItemKind; title: string }[] = [
  { kind: "choice", title: "Choices" },
  { kind: "constraint", title: "Constraints" },
  { kind: "suggestion", title: "Suggestions" },
  { kind: "artifact", title: "Evidence" }
];

const LINK_WORD: Record<DraftLink, string> = {
  connecting: "Connecting…",
  live: "Live",
  reconnecting: "Reconnecting… changes made meanwhile appear when it's back",
  polling: "Updates every few seconds",
  off: "Not live"
};

/** How long a new item stays marked as new. */
const FRESH_MS = 4000;

function author(item: Pick<DraftItem, "by">): string {
  if (item.by.surface === "operator") return item.by.name ?? "you";
  const agent = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode" }[item.by.surface];
  return item.by.name ? `${item.by.name} (${agent})` : agent;
}

/** Text of the refusal, in the panel's plain words. */
function refusalWords(error: unknown): string {
  if (error instanceof DraftWriteError) {
    if (error.refusal === "stale") return "Someone changed it just now. Review the latest draft before you try again.";
    if (error.refusal === "excluded") return "Keeping is off for this Project. Turn it on under Sharing to keep things again.";
    return error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

export function DraftPanel({ project, place }: { project: string; place: DraftPlace }) {
  const overHttp = useOverHttp();
  const live = useLiveDraft(project, overHttp);
  const view = live.view;
  if (!view) return null;
  return <DraftBody key={project} project={project} place={place} view={view} link={live.link} pushed={live.pushed} accept={live.accept} live={live.link === "live"} />;
}

function DraftBody({ project, place, view, link, pushed, accept, live }: { project: string; place: DraftPlace; view: DraftView; link: DraftLink; pushed: boolean; accept: (v: DraftView) => void; live: boolean }) {
  const announcer = useAnnouncer();
  const [pending, setPending] = useState<{ ops: DraftOp[]; base: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const seen = useRef<Set<string> | null>(null);
  const mine = useRef<Set<string>>(new Set());

  // Visible latency: a pushed revision, from its durable write to now, once drawn.
  useEffect(() => {
    if (pushed && view.at) recordDrawn(Date.now() - Date.parse(view.at));
  }, [view, pushed]);

  // New arrivals: marked for a moment and said once; the first view is not "new".
  useEffect(() => {
    const designItems = view.design.items.filter((item) => item.kind !== "idea");
    const ids = new Set(designItems.map((i) => i.id));
    if (seen.current === null) {
      seen.current = ids;
      return;
    }
    const arrived = designItems.filter((i) => !seen.current!.has(i.id));
    seen.current = ids;
    if (arrived.length === 0) return;
    setFresh((f) => new Set([...f, ...arrived.map((i) => i.id)]));
    for (const item of arrived) {
      if (!mine.current.has(item.id)) announcer.announce(`draft:${project}:${item.id}`, `New ${item.kind === "step" ? "draft step" : item.kind} from ${author(item)}: ${item.text}`);
    }
    const timer = setTimeout(() => setFresh((f) => new Set([...f].filter((id) => !arrived.some((i) => i.id === id)))), FRESH_MS);
    return () => clearTimeout(timer);
  }, [view, project, announcer]);

  const consent = view.consent.operator;
  const asking = consent === null && (pending !== null || view.asked);

  /** One write; without a live stream, reads back at once so the change shows. */
  const write = async (ops: DraftOp[], base = view.revision): Promise<boolean> => {
    setNote(null);
    try {
      const receipt = await draftClient.submit(project, base, ops);
      for (const id of receipt.itemIds) if (id) mine.current.add(id);
      if (receipt.conflicts.length) setNote("Someone changed it meanwhile: both versions are shown on the item.");
      if (!live) {
        const again = await draftClient.read(project);
        if (again) accept(again);
      }
      return true;
    } catch (error) {
      if (error instanceof DraftWriteError && error.refusal === "no-consent") {
        setPending({ ops, base });
        return false;
      }
      setNote(refusalWords(error));
      if (!live || (error instanceof DraftWriteError && error.refusal === "stale")) {
        const again = await draftClient.read(project).catch(() => null);
        if (again) accept(again);
      }
      return false;
    }
  };

  /** Something meaningful to keep: asked first when the Project hasn't answered yet. */
  const keep = async (ops: DraftOp[]): Promise<boolean> => {
    if (consent === null) {
      setPending({ ops, base: view.revision });
      return false;
    }
    return write(ops);
  };

  const answer = async (yes: boolean) => {
    setNote(null);
    try {
      const answer = await draftClient.consent(project, "operator", yes ? "on" : "off", consent === null);
      accept(answer);
      setPending(null);
      if (yes && pending && answer.consent.operator === "on") await write(pending.ops, pending.base);
      if (answer.consent.operator === "off") setNote("Nothing from here is kept for this Project. You can change that under Sharing.");
    } catch (error) {
      setNote(refusalWords(error));
    }
  };

  const ready = draftReadiness(view);
  const items = view.design.items.filter((item) => item.kind !== "idea");
  const steps = items.filter((i) => i.kind === "step");
  const empty = items.length === 0 && !view.design.title;
  const headingId = `draft-${place}-${project}`;

  const body = (
    <section className="draft-panel stack" aria-labelledby={headingId} data-draft-place={place}>
      <div className="spread">
        <h2 id={headingId} className="t-label draft-title">
          {view.design.title || "Design"} <span className="muted t-small">draft</span>
        </h2>
        <span className="t-small muted draft-link" data-link={link}>
          {LINK_WORD[link]}
        </span>
      </div>

      {consent === null && !asking && (
        <p className="t-small muted draft-hint">
          What you settle here can become one shared draft, a Design and its draft Plan, for this Project. You're asked once before anything is kept, and the conversation itself is never shared.
        </p>
      )}
      {asking && (
        <div className="draft-ask panel-sunken stack" role="group" aria-labelledby={`${headingId}-ask`}>
          <p id={`${headingId}-ask`}>
            Keep a shared draft for this Project? Only the items you see here are kept, never the conversation. You and coding agents you allow can read it. You can remove items or turn it off at any time.
          </p>
          <div className="row draft-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void answer(true)}>
              Keep
            </button>
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => void answer(false)}>
              Don't keep
            </button>
          </div>
        </div>
      )}
      {consent === "off" && <p className="t-small muted">Nothing new is kept for this Project (turned off under Sharing).</p>}

      {!empty && (
        <p className="t-small draft-readiness" data-ready={ready.ready}>
          {ready.steps === 0 ? "No steps yet" : `Draft Plan: ${ready.steps} ${ready.steps === 1 ? "step" : "steps"}`}
          {" · "}
          {ready.ready ? "ready to review" : `needs ${ready.missing.join(" and ")}`}
          {" · "}
          <span className="muted">starts nothing</span>
        </p>
      )}

      {GROUPS.map((g) => {
        const list = items.filter((i) => i.kind === g.kind);
        if (list.length === 0) return null;
        return (
          <div key={g.kind} className="stack draft-group">
            <h3 className="t-small draft-group-title">{g.title}</h3>
            <ul className="draft-items stack">
              {list.map((item) => (
                <DraftRow key={item.id} project={project} item={item} fresh={fresh.has(item.id)} revision={view.revision} write={write} />
              ))}
            </ul>
          </div>
        );
      })}
      {steps.length > 0 && (
        <div className="stack draft-group">
          <h3 className="t-small draft-group-title">Draft Plan</h3>
          <ol className="draft-items draft-steps stack">
            {steps.map((item) => (
              <DraftRow key={item.id} project={project} item={item} fresh={fresh.has(item.id)} revision={view.revision} write={write} />
            ))}
          </ol>
        </div>
      )}

      <AddItem keep={keep} disabled={consent === "off"} label={`Add to the draft of ${project}`} />
      {note && (
        <p className="t-small draft-note" role="status">
          {note}
        </p>
      )}
      <Sharing project={project} view={view} accept={accept} />
    </section>
  );

  if (place !== "conversation") return body;
  // Beside the conversation it folds to one line until opened, so it never pushes the talk away.
  return (
    <details className="draft-fold panel" open={asking || undefined}>
      <summary className="t-small">
        {empty ? "Draft a design together" : "Draft"}{view.design.title ? `: ${view.design.title}` : ""}
        {items.length > 0 ? ` · ${items.length} ${items.length === 1 ? "item" : "items"}` : ""}
        {steps.length > 0 ? ` · ${ready.ready ? "ready to review" : `${steps.length} ${steps.length === 1 ? "step" : "steps"}`}` : ""}
      </summary>
      {body}
    </details>
  );
}

function AddItem({ keep, disabled, label }: { keep: (ops: DraftOp[]) => Promise<boolean>; disabled: boolean; label: string }) {
  const [kind, setKind] = useState<DraftItemKind>("choice");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const words = text.trim();
    if (!words || busy) return;
    setBusy(true);
    // Cleared only once kept; an unanswered ask keeps the words in the box too.
    if (await keep([{ op: "add", kind, text: words }])) setText("");
    setBusy(false);
  };
  return (
    <form className="row draft-add" onSubmit={(e) => void submit(e)} aria-label={label}>
      <label className="sr-only" htmlFor={`${label}-kind`}>
        Kind
      </label>
      <select id={`${label}-kind`} className="field draft-kind" value={kind} onChange={(e) => setKind(e.target.value as DraftItemKind)} disabled={disabled}>
        {ADDABLE.map((a) => (
          <option key={a.kind} value={a.kind}>
            {a.word}
          </option>
        ))}
      </select>
      <label className="sr-only" htmlFor={`${label}-text`}>
        What to keep
      </label>
      <input id={`${label}-text`} className="field grow" value={text} onChange={(e) => setText(e.target.value)} maxLength={600} placeholder="A choice, constraint or step" disabled={disabled} />
      <button type="submit" className="btn btn-sm" disabled={disabled || busy || !text.trim()}>
        Add
      </button>
    </form>
  );
}

/** Settles an item's conflicts by restating what it holds now (the service clears the conflicts the author has seen). */
export function keepCurrent(item: DraftItem): DraftOp {
  const op: DraftOp = { op: "edit", id: item.id };
  for (const c of item.conflicts ?? []) {
    if (c.field === "text") op.text = item.text;
    else if (c.field === "ref" && item.ref) op.ref = item.ref;
    else if (c.field === "refRevision" && item.refRevision) op.refRevision = item.refRevision;
  }
  if (op.text === undefined && op.ref === undefined && op.refRevision === undefined) op.text = item.text;
  return op;
}

function DraftRow({ project, item, fresh, revision, write }: { project: string; item: DraftItem; fresh: boolean; revision: number; write: (ops: DraftOp[], base?: number) => Promise<boolean> }) {
  const [editing, setEditing] = useState<{ text: string; base: number } | null>(null);
  const [why, setWhy] = useState<DraftWhy | "reading" | { error: string } | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const back = useRef(false);

  const isEditing = editing !== null;
  useEffect(() => {
    // The operator pressed Edit: the box takes focus. Updates never move it.
    if (isEditing) input.current?.focus();
  }, [isEditing]);
  useEffect(() => {
    // Focus goes back to Edit only after the operator's own Save or Cancel.
    if (!editing && back.current) {
      back.current = false;
      editButton.current?.focus();
    }
  }, [editing]);

  const save = async () => {
    if (!editing) return;
    const words = editing.text.trim();
    if (words && words !== item.text) await write([{ op: "edit", id: item.id, text: words }], editing.base);
    back.current = true;
    setEditing(null);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      back.current = true;
      setEditing(null);
    }
  };
  const toggleWhy = async () => {
    if (why) return setWhy(null);
    setWhy("reading");
    try {
      setWhy(await draftClient.why(project, item.id));
    } catch (error) {
      setWhy({ error: error instanceof Error ? error.message : String(error) });
    }
  };
  const whyId = `why-${item.id}`;

  return (
    <li className="draft-item stack" data-fresh={fresh || undefined} data-item={item.id}>
      {editing ? (
        <form
          className="row draft-edit"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label className="sr-only" htmlFor={`edit-${item.id}`}>
            Correct this {item.kind}
          </label>
          <input id={`edit-${item.id}`} ref={input} className="field grow" value={editing.text} maxLength={600} onChange={(e) => setEditing({ ...editing, text: e.target.value })} onKeyDown={onKey} />
          <button type="submit" className="btn btn-sm">
            Save
          </button>
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={() => {
              back.current = true;
              setEditing(null);
            }}
          >
            Cancel
          </button>
        </form>
      ) : (
        <div className="spread draft-line">
          <span className="grow draft-text">
            {item.text}
            {item.ref && <span className="t-small muted"> · {item.ref}</span>}
            <span className="t-small muted"> · {author(item)}</span>
            {fresh && <span className="t-small draft-fresh"> · new</span>}
          </span>
          <span className="row-tight draft-actions">
            <button type="button" className="btn btn-quiet btn-sm" aria-expanded={why !== null} aria-controls={whyId} onClick={() => void toggleWhy()}>
              Why
            </button>
            <button type="button" ref={editButton} className="btn btn-quiet btn-sm" onClick={() => setEditing({ text: item.text, base: revision })} aria-label={`Edit: ${item.text}`}>
              Edit
            </button>
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => void write([{ op: "remove", id: item.id }], item.revision)} aria-label={`Remove: ${item.text}`}>
              Remove
            </button>
          </span>
        </div>
      )}
      {item.conflicts?.length ? (
        <div className="draft-conflict panel-sunken stack" role="group" aria-label={`Conflict on: ${item.text}`}>
          <p className="t-small">Two versions; the one above is kept until you choose.</p>
          {item.conflicts.map((c, i) => (
            <div key={`${c.revision}-${i}`} className="spread">
              <span className="t-small grow">
                “{c.value}” · {author(c)}
              </span>
              <span className="row-tight">
                <button type="button" className="btn btn-sm" onClick={() => void write([{ op: "edit", id: item.id, [c.field]: c.value }], revision)}>
                  Use this
                </button>
              </span>
            </div>
          ))}
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => void write([keepCurrent(item)], revision)}>
            Keep the one above
          </button>
        </div>
      ) : null}
      {why !== null && (
        <div id={whyId} className="draft-why panel-sunken stack t-small">
          <WhyView why={why} />
        </div>
      )}
    </li>
  );
}

function WhyView({ why }: { why: DraftWhy | "reading" | { error: string } }) {
  if (why === "reading") return <p className="muted">Reading where it came from…</p>;
  if ("error" in why) return <p>Couldn't read where it came from: {why.error}</p>;
  return (
    <>
      {why.intent && (
        <div className="stack">
          <p className="t-label">What you said</p>
          <blockquote className="draft-quote">{why.intent.text}</blockquote>
        </div>
      )}
      {why.context.map((line) => (
        <div key={line.messageId} className="stack">
          <p className="t-label">Context, not your words ({line.from})</p>
          <blockquote className="draft-quote muted">{line.text}</blockquote>
        </div>
      ))}
      {why.evidence && (
        <p>
          <span className="t-label">Evidence:</span> {why.evidence.ref}
          {why.evidence.refRevision ? ` at ${why.evidence.refRevision}` : ""}
        </p>
      )}
      {why.source.state !== "available" && <p>{why.source.reason}</p>}
      {why.source.state === "available" && !why.intent && <p>This came from what was said around your words, not from your own.</p>}
    </>
  );
}

function Sharing({ project, view, accept }: { project: string; view: DraftView; accept: (v: DraftView) => void }) {
  const [error, setError] = useState<string | null>(null);
  const toggle = async (scope: "operator" | "agents", on: boolean) => {
    setError(null);
    try {
      accept(await draftClient.consent(project, scope, on ? "on" : "off"));
    } catch (e) {
      setError(refusalWords(e));
    }
  };
  const row = (scope: "operator" | "agents", label: string) => {
    const on = view.consent[scope] === "on";
    return (
      <div className="spread">
        <span className="grow">{label}</span>
        <button type="button" className="btn btn-quiet btn-sm" aria-pressed={on} onClick={() => void toggle(scope, !on)}>
          {on ? "On" : "Off"}
        </button>
      </div>
    );
  };
  return (
    <details className="draft-sharing t-small">
      <summary>Sharing</summary>
      <div className="stack">
        {row("operator", `Keep what's settled here and with ${coordinatorName()}`)}
        {row("agents", "Let connected coding agents add to it")}
        <p className="muted">Off keeps what is already there and adds nothing new. Remove an item to take it out.</p>
        {error && <p role="status">{error}</p>}
      </div>
    </details>
  );
}
