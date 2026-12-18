/**
 * The Lab's idea board on an experiment's page (contract/labIdeas.ts): a
 * whiteboard for loose ideas, words and pictures, that never starts work by
 * itself. Iris reads it after a quiet spell (or on "Make sense of these now")
 * at the involvement the operator picks, and her change requests wait for
 * Build it. It folds as it grows: few ideas show in full, many show their
 * first line and the newest five, and what's used or built folds away.
 */
import { useRef, useState, type FormEvent } from "react";
import {
  INVOLVEMENT,
  INVOLVEMENT_WORDS,
  TEMPERATURE_MAX,
  boardFold,
  ideaPreview,
  temperatureWord,
  type ChangeRequest,
  type Idea,
  type IdeaBoard as Board,
  type IdeaSettings,
  type Involvement
} from "../contract/labIdeas.ts";
import { useIdeaBoard, type IdeasClient } from "../client/labIdeas.ts";
import { useKeptText } from "../client/keptWords.ts";
import { PictureTray, usePictures } from "../components/PictureTray.tsx";

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function IdeaBoard({ name, title }: { name: string; title: string }) {
  const { board, state, client, set } = useIdeaBoard(name);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (state === "off" || (state === "reading" && !board)) return null;
  if (!board) return <p className="t-small">The idea board couldn't load.</p>;

  const run = async (work: () => Promise<Board & { did?: string[] }>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await work();
      set(next);
      setSaid(next.did?.join(" ") ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const waiting = board.ideas.filter((i) => !i.usedBy);
  const used = board.ideas.filter((i) => i.usedBy);
  const open = board.requests.filter((r) => r.state === "open");
  const building = board.requests.filter((r) => r.state === "building");
  const level = board.settings.involvement;

  return (
    <section className="panel stack idea-board" aria-labelledby="ideas-head">
      <div className="row idea-board-head">
        <h2 className="t-heading grow" id="ideas-head">
          Ideas
        </h2>
        <IrisSetting settings={board.settings} client={client} onSaved={(settings) => set({ ...board, settings })} disabled={!!board.irisOff} />
      </div>
      <p className="t-small" style={{ margin: 0 }}>
        Spitball here about {title}: words, pictures, half-thoughts. Nothing gets built until you press Build it.
      </p>

      <AddIdea
        name={name}
        client={client}
        onAdded={(b) => {
          set(b);
          setSaid(null);
        }}
      />

      <IrisStatus board={board} busy={busy} onLook={() => void run(() => client.act({ name, op: "look" }))} />
      {said && (
        <p className="t-small" role="status" style={{ margin: 0 }}>
          {said}
        </p>
      )}
      {error && (
        <p className="t-small" role="alert" style={{ margin: 0 }}>
          {error}
        </p>
      )}

      {open.length > 0 && (
        <section className="stack" aria-labelledby="ideas-requests">
          <h3 className="t-label" id="ideas-requests">
            Ready to build ({open.length})
          </h3>
          <ul className="stack idea-requests">
            {open.map((r) => (
              <RequestCard key={r.id} r={r} busy={busy} onBuild={() => void run(() => client.act({ name, op: "build", id: r.id }))} onDrop={() => void run(() => client.act({ name, op: "drop", id: r.id }))} onEdit={(what) => void run(() => client.act({ name, op: "edit", id: r.id, what }))} />
            ))}
          </ul>
        </section>
      )}

      {waiting.length > 0 && <Waiting ideas={waiting} client={client} busy={busy} onRemove={(id) => void run(() => client.act({ name, op: "remove", id }))} level={level} />}

      {(building.length > 0 || used.length > 0) && (
        <details className="idea-done">
          <summary className="t-small">
            {[building.length ? `${building.length} being built` : "", used.length ? `${used.length} idea${used.length === 1 ? "" : "s"} used` : ""].filter(Boolean).join(" · ")}
          </summary>
          <ul className="stack t-small">
            {building.map((r) => (
              <li key={r.id}>Being built: {r.title}</li>
            ))}
            {used.map((i) => (
              <li key={i.id}>Used: {ideaPreview(i.words || "A picture", 1, 120).text}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function AddIdea({ name, client, onAdded }: { name: string; client: IdeasClient; onAdded: (b: Board) => void }) {
  const { text, setText, sending, done } = useKeptText(`ideas:${name}`);
  const pictures = usePictures();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = !!text.trim() || pictures.ready.length > 0;
  const add = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!ready || busy || pictures.adding) return;
    setBusy(true);
    setError(null);
    sending(text);
    const sent = pictures.ready;
    const typed = text;
    try {
      onAdded(await client.add({ name, words: typed.trim(), ...(sent.length ? { pictures: sent } : {}) }));
      // Only what was sent leaves the box; anything typed meanwhile stays.
      setText((t) => (t === typed ? "" : t.startsWith(typed) ? t.slice(typed.length).trimStart() : t));
      pictures.clear(sent);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      done();
      setBusy(false);
    }
  };
  return (
    <form className="stack idea-add" onSubmit={(e) => void add(e)} data-dragging={pictures.dragging ? "" : undefined} onDragOver={pictures.onDragOver} onDragLeave={pictures.onDragLeave} onDrop={pictures.onDrop}>
      <label className="sr-only" htmlFor={`idea-${name}`}>
        An idea for the board
      </label>
      <textarea
        id={`idea-${name}`}
        className="field"
        rows={2}
        value={text}
        placeholder="What if…"
        onChange={(e) => setText(e.target.value)}
        onPaste={pictures.onPaste}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void add();
        }}
      />
      <PictureTray pictures={pictures} disabled={busy} />
      <div className="row">
        <button type="submit" className="btn" disabled={!ready || busy || pictures.adding}>
          {busy ? "Adding…" : "Add to the board"}
        </button>
        {error && (
          <span className="t-small" role="alert">
            {error}
          </span>
        )}
      </div>
    </form>
  );
}

function IrisStatus({ board, busy, onLook }: { board: Board; busy: boolean; onLook: () => void }) {
  const level = board.settings.involvement;
  const fresh = board.ideas.some((i) => !i.usedBy && !(level === "advice" && i.advice));
  let line: string;
  if (board.irisOff) line = "Iris isn't running on this host, so she won't look; your ideas are kept.";
  else if (level === "off") line = "Iris is off: your ideas wait as you wrote them.";
  else if (board.thinking) line = "Iris is looking at your ideas…";
  else if (board.nextLook) line = `Iris looks at these around ${timeOf(board.nextLook)}, once things go quiet.`;
  else line = fresh ? "These ideas are still on the board." : "Add a few ideas; Iris looks once things go quiet.";
  const canLook = !board.irisOff && level !== "off" && !board.thinking && (fresh || level === "yes-and");
  return (
    <div className="stack idea-iris">
      <div className="row">
        <p className="t-small grow" role="status" style={{ margin: 0 }}>
          {line}
        </p>
        {canLook && (
          <button type="button" className="btn btn-quiet" onClick={onLook} disabled={busy}>
            Make sense of these now
          </button>
        )}
      </div>
      {board.problem && (
        <p className="t-small" role="alert" style={{ margin: 0 }}>
          {board.problem}
        </p>
      )}
      {board.notes && (
        <p className="t-small idea-notes" style={{ margin: 0 }}>
          <span className="t-label">Iris: </span>
          {board.notes}
        </p>
      )}
    </div>
  );
}

function Waiting({ ideas, client, busy, onRemove, level }: { ideas: Idea[]; client: IdeasClient; busy: boolean; onRemove: (id: string) => void; level: Involvement }) {
  const [all, setAll] = useState(false);
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const fold = all ? { shown: boardFold(ideas, ideas.length).shown, folded: 0 } : boardFold(ideas);
  // The more there are, the shorter each one shows.
  const lines = ideas.length > 3 ? 1 : 3;
  return (
    <section className="stack" aria-labelledby="ideas-waiting">
      <h3 className="t-label" id="ideas-waiting">
        On the board ({ideas.length})
      </h3>
      <ul className="stack idea-list">
        {fold.shown.map((i) => {
          const full = openIds.has(i.id);
          const preview = ideaPreview(i.words, lines);
          return (
            <li key={i.id} className="idea">
              <div className="row idea-row">
                <p className="grow idea-words" style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                  {i.words ? (full ? i.words : preview.text) : <span className="t-small">A picture</span>}
                </p>
                <button type="button" className="btn btn-quiet" onClick={() => onRemove(i.id)} disabled={busy} aria-label={`Remove idea: ${preview.text.slice(0, 60) || "a picture"}`}>
                  Remove
                </button>
              </div>
              {preview.more && (
                <button type="button" className="btn btn-quiet idea-more" aria-expanded={full} onClick={() => setOpenIds((s) => new Set(full ? [...s].filter((x) => x !== i.id) : [...s, i.id]))}>
                  {full ? "Less" : "More"}
                </button>
              )}
              {i.pictures.length > 0 && (
                <ul className="ask-tray" aria-label="Pictures with this idea">
                  {i.pictures.map((p, n) => (
                    <li key={p} className="ask-pic" data-state="ready">
                      <img src={client.picture(p)} alt={`Picture ${n + 1} of ${i.pictures.length} with this idea`} loading="lazy" />
                    </li>
                  ))}
                </ul>
              )}
              {level === "advice" && i.advice && (
                <p className="t-small idea-advice" style={{ margin: 0 }}>
                  <span className="t-label">Iris: </span>
                  {i.advice}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {fold.folded > 0 && (
        <button type="button" className="btn btn-quiet" onClick={() => setAll(true)}>
          Show {fold.folded} more
        </button>
      )}
    </section>
  );
}

function RequestCard({ r, busy, onBuild, onDrop, onEdit }: { r: ChangeRequest; busy: boolean; onBuild: () => void; onDrop: () => void; onEdit: (what: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [what, setWhat] = useState(r.what);
  const tag = r.kind === "polished" ? "From your ideas" : `Iris's idea${r.temperature !== undefined ? ` · ${temperatureWord(r.temperature)}` : ""}`;
  return (
    <li className="idea-request stack" data-kind={r.kind}>
      <div className="row">
        <strong className="grow">{r.title}</strong>
        <span className="t-label idea-tag">{tag}</span>
      </div>
      {editing ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            onEdit(what);
            setEditing(false);
          }}
        >
          <label className="sr-only" htmlFor={`req-${r.id}`}>
            What to change
          </label>
          <textarea id={`req-${r.id}`} className="field" rows={3} value={what} onChange={(e) => setWhat(e.target.value)} />
          <div className="row">
            <button type="submit" className="btn" disabled={!what.trim() || busy}>
              Save
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{r.what}</p>
      )}
      {r.why && <p className="t-small" style={{ margin: 0 }}>Why: {r.why}</p>}
      {r.done.length > 0 && (
        <details>
          <summary className="t-small">Done when</summary>
          <ul className="t-small">
            {r.done.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </details>
      )}
      {!editing && (
        <div className="row">
          <button type="button" className="btn btn-primary" onClick={onBuild} disabled={busy}>
            Build it
          </button>
          <button type="button" className="btn btn-quiet" onClick={() => setEditing(true)} disabled={busy}>
            Edit
          </button>
          <button type="button" className="btn btn-quiet" onClick={onDrop} disabled={busy}>
            Drop
          </button>
        </div>
      )}
    </li>
  );
}

function IrisSetting({ settings, client, onSaved, disabled }: { settings: IdeaSettings; client: IdeasClient; onSaved: (s: IdeaSettings) => void; disabled: boolean }) {
  const [error, setError] = useState<string | null>(null);
  // Sliders fire many saves; only the latest answer may set the screen.
  const latest = useRef(0);
  const save = async (next: IdeaSettings) => {
    setError(null);
    const mine = ++latest.current;
    try {
      const saved = await client.settings(next);
      if (mine === latest.current) onSaved(saved);
    } catch (e) {
      if (mine === latest.current) setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="stack idea-setting">
      <label className="row">
        <span className="t-label">Iris</span>
        <select className="field" value={settings.involvement} disabled={disabled} onChange={(e) => void save({ ...settings, involvement: e.target.value as Involvement })} aria-describedby="iris-says">
          {INVOLVEMENT.map((l) => (
            <option key={l} value={l}>
              {INVOLVEMENT_WORDS[l].label}
            </option>
          ))}
        </select>
      </label>
      <p className="t-small" id="iris-says" style={{ margin: 0 }}>
        {INVOLVEMENT_WORDS[settings.involvement].says}
      </p>
      {settings.involvement === "yes-and" && (
        <div className="row idea-range" role="group" aria-label="How bold Iris's suggestions are">
          <label className="row">
            <span className="t-small">From</span>
            <input type="range" min={0} max={TEMPERATURE_MAX} value={settings.low} onChange={(e) => void save({ ...settings, low: Math.min(Number(e.target.value), settings.high) })} aria-valuetext={`${settings.low}, ${temperatureWord(settings.low)}`} />
            <span className="t-small">{temperatureWord(settings.low)}</span>
          </label>
          <label className="row">
            <span className="t-small">to</span>
            <input type="range" min={0} max={TEMPERATURE_MAX} value={settings.high} onChange={(e) => void save({ ...settings, high: Math.max(Number(e.target.value), settings.low) })} aria-valuetext={`${settings.high}, ${temperatureWord(settings.high)}`} />
            <span className="t-small">{temperatureWord(settings.high)}</span>
          </label>
        </div>
      )}
      {error && (
        <p className="t-small" role="alert" style={{ margin: 0 }}>
          {error}
        </p>
      )}
    </div>
  );
}
