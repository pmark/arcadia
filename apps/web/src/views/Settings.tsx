/**
 * A project's Settings (docs/design/settings/README.md §4.1): one line per
 * row with its current value; a tap opens that row in place. Each row has its
 * own link (design/settingsRows.ts), and opening or closing one replaces the
 * address rather than adding history, so Back leaves Settings.
 *
 * Every save goes through the host's loop verbs (renameProject,
 * updateSettings, moveProject, setTheme) and their checks; the app itself
 * writes no file. Look writes the room's docs/design/theme.json through the
 * host, the theme's one home, so every room view picks it up. A
 * save first reads the change back ("Daily starts: 12 → 20") and waits for
 * Yes; after it, Undo puts the old value back for a few seconds.
 */
import { useEffect, useState, type ReactNode } from "react";
import { DRAWN_MARK, ICON_AUTO, ICON_NONE, INSTRUCTIONS_MAX, PUSH_CHANNELS, type Brand, type LoopSettings, type OperatorSource, type PushChannel, type RoomPush, type ThemeInput } from "../contract/operator.ts";
import { BRAND_SWATCHES, MARK_CHOICES, markIssue } from "../contract/newProject.ts";
import { statusHueClash } from "../design/brand.ts";
import { Mark } from "../components/Mark.tsx";
import { Scope } from "../components/Scope.tsx";
import { useRead, useSource, useWrite } from "../client/data.tsx";
import { fieldDomId, portfolioSettingsHref, resolveField, resolveRow, ROOM_ROWS, ROW_FIELDS, rowDomId, settingsHref, type RoomRow } from "../design/settingsRows.ts";
import type { FullProject } from "./Project.tsx";
import { PlacesEditor, placesWords } from "../components/Places.tsx";
import { ExperimentsSetting } from "./ProjectExperiments.tsx";

/** How long Undo stays on a row after a save (DESIGN.md §6.7). */
export const UNDO_MS = 5_000;

export const ROW_LABEL: Record<RoomRow, string> = {
  name: "Name",
  instructions: "Standing instructions",
  repository: "Repository and folder",
  review: "Review skill",
  push: "Push channels",
  caps: "Autopilot caps",
  look: "Look",
  icon: "App icon",
  links: "Where it runs"
};

const CHANNEL_WORD: Record<PushChannel, string> = { ntfy: "ntfy", pushover: "Pushover", discord: "Discord" };

/** Where a row's value comes from: set for this project, or following the portfolio or the default. */
export type RowSource = "set" | "follows";

/** A row's closed line: its value in plain words, and where that value comes from. */
export function rowLine(row: RoomRow, p: FullProject): { value: string; source: RowSource } {
  const s = p.settings;
  switch (row) {
    case "name":
      return { value: p.title, source: "set" };
    case "instructions": {
      const first = s.instructions?.trim().split("\n")[0];
      return first ? { value: first, source: "set" } : { value: "None", source: "follows" };
    }
    case "repository":
      return { value: `${p.repoPath} · ${p.memoryIndex}`, source: "set" };
    case "review":
      return !s.reviewSkill || s.reviewSkill === "auto" ? { value: "Automatic (the coding agent's own review, else arcadia-code-review)", source: "follows" } : { value: s.reviewSkill, source: "set" };
    case "push":
      return { value: pushWords(s.push), source: s.push === undefined || s.push === "follow" ? "follows" : "set" };
    case "caps":
      return { value: capsWords(s), source: "set" };
    case "look":
      return p.brand ? { value: lookWords(lookOf(p.brand)), source: "set" } : { value: "Arcadia's own look: no theme yet", source: "follows" };
    case "icon":
      return { value: iconWords(s.icon, p.icon ?? null), source: !s.icon || s.icon === ICON_AUTO ? "follows" : "set" };
    case "links":
      return { value: placesWords(p), source: s.links?.length ? "set" : "follows" };
  }
}

/** The icon row's closed line: automatic (and whether one was found), none, or the chosen file. */
export function iconWords(choice: string | undefined, shown: string | null): string {
  if (choice === ICON_NONE) return "None: the room's own mark";
  if (!choice || choice === ICON_AUTO) return shown ? "Automatic: its own app icon, found in its folder" : "Automatic: none found in its folder, so the room's own mark";
  return shown ? choice : `${choice} (not readable now, so the room's own mark)`;
}

/** The look a brand saves as: its accent and its one-emoji mark ("" when it shows the name's first letter, DRAWN_MARK for its drawn mark). */
export function lookOf(brand: Brand | null): ThemeInput {
  if (!brand) return { accent: "", mark: "" };
  const mark = brand.mark.kind === "path" ? DRAWN_MARK : markIssue(brand.mark.value) === null ? brand.mark.value : "";
  return { accent: brand.accent.toLowerCase(), mark };
}

/** "🧭 Teal accent", a custom colour as its hex ("… accent"), "Teal accent, its drawn mark", or with no mark "Teal accent, first letter as mark". */
export function lookWords(look: ThemeInput): string {
  const swatch = BRAND_SWATCHES.find((s) => s.hex === look.accent)?.name;
  const colour = `${swatch ?? look.accent} accent`;
  if (look.mark === DRAWN_MARK) return `${colour}, its drawn mark`;
  return look.mark ? `${look.mark} ${colour}` : `${colour}, first letter as mark`;
}

export function pushWords(push: RoomPush | undefined): string {
  if (push === undefined || push === "follow") return "Follows the portfolio";
  if (push === "quiet") return "Quiet: no pings from this project";
  return push.length ? `Only ${push.map((c) => CHANNEL_WORD[c]).join(", ")}` : "No channels picked: no pings";
}

export function capsWords(s: LoopSettings): string {
  const parts = [`${s.maxConcurrent} at once`, `${s.maxStartsPerDay} a day`, `${s.maxAttempts} ${s.maxAttempts === 1 ? "try" : "tries"}`];
  if (s.paused) parts.push("paused");
  return parts.join(" · ");
}

/** The read-back of a change: one "Label: before → after" per field that changed. */
export function readBack(fields: { label: string; before: unknown; after: unknown }[]): string[] {
  const word = (v: unknown) => (typeof v === "boolean" ? (v ? "on" : "off") : v === undefined || v === null || v === "" ? "none" : Array.isArray(v) ? v.join(", ") || "none" : String(v));
  return fields.filter((f) => JSON.stringify(f.before ?? null) !== JSON.stringify(f.after ?? null)).map((f) => `${f.label}: ${clip(word(f.before))} → ${clip(word(f.after))}`);
}

const clip = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
};

export function SettingsView({ project, row, field }: { project: FullProject; row: string | null; field: string | null }) {
  const slug = project.slug;
  const linked = resolveRow(row);
  const [open, setOpen] = useState<RoomRow | null>(linked);
  const [saved, setSaved] = useState<{ row: RoomRow; words: string; undo: (() => Promise<unknown>) | null } | null>(null);
  const { run, busy, error } = useWrite();
  /** The row whose Undo ran last, so a refusal shows in that row. */
  const [undone, setUndone] = useState<RoomRow | null>(null);

  // A link (or a hash change) opens its row, scrolls to it and focuses its field.
  useEffect(() => {
    setOpen(linked);
    if (!linked) return;
    const target = resolveField(linked, field) ?? ROW_FIELDS[linked][0];
    const frame = requestAnimationFrame(() => {
      document.getElementById(rowDomId(linked))?.scrollIntoView?.({ block: "nearest" });
      document.getElementById(fieldDomId(linked, target))?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [linked, field, slug]);

  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [saved]);

  // Opening or closing a row replaces the address: it always holds the link to what is open, and Back leaves Settings.
  const toggle = (r: RoomRow) => {
    const next = open === r ? null : r;
    setOpen(next);
    if (typeof window !== "undefined") window.history.replaceState(null, "", next ? settingsHref(slug, next) : settingsHref(slug));
  };
  const done = (r: RoomRow, words: string, undo: (() => Promise<unknown>) | null) => {
    setSaved({ row: r, words, undo });
    setOpen(null);
    window.history.replaceState(null, "", settingsHref(slug));
  };

  return (
    <section className="stack settings" aria-label={`${project.title} settings`}>
      {row && !linked && (
        <p className="t-small settings-gone" role="status">
          That setting isn't here any more.
        </p>
      )}
      <ul className="settings-rows stack" role="list">
        {ROOM_ROWS.map((r) => {
          const line = rowLine(r, project);
          const isOpen = open === r;
          return (
            <li key={r} id={rowDomId(r)} className="settings-row panel" data-open={isOpen || undefined}>
              <button
                type="button"
                className="settings-line row"
                aria-expanded={isOpen}
                aria-controls={`${rowDomId(r)}-body`}
                onClick={() => toggle(r)}
              >
                <SourceMark source={line.source} />
                {/* The name is the whole line, said in order; the mark's meaning is in words too, never the shape alone. */}
                <span className="settings-name">{ROW_LABEL[r]}</span>
                <span className="sr-only">, </span>
                <span className="settings-value grow">{line.value}</span>
                <span className="sr-only">, {line.source === "set" ? "set for this project" : "follows the portfolio or the default"}.</span>
                <Chevron open={isOpen} />
              </button>
              {saved?.row === r && !isOpen && (
                <p className="t-small row settings-saved" role="status">
                  <span className="grow">Saved. {saved.words}</span>
                  {saved.undo && (
                    <button
                      type="button"
                      className="btn btn-quiet"
                      disabled={busy}
                      onClick={() => {
                        const undo = saved.undo!;
                        setSaved(null);
                        setUndone(r);
                        void run(() => undo());
                      }}
                    >
                      Undo
                    </button>
                  )}
                </p>
              )}
              {undone === r && error && (
                <p className="t-small settings-problem" role="alert">
                  Undo didn't go through: {error.message}
                </p>
              )}
              {isOpen && (
                <div id={`${rowDomId(r)}-body`} className="settings-body stack">
                  <RowEditor row={r} project={project} onSaved={(words, undo) => done(r, words, undo)} />
                  <a className="ref t-small settings-link" href={settingsHref(slug, r)}>
                    Link to this setting
                  </a>
                </div>
              )}
            </li>
          );
        })}
        {/* Off for every project until turned on here (views/ProjectExperiments.tsx). */}
        <ExperimentsSetting slug={slug} />
      </ul>
      <a className="ref t-small settings-shared" href={portfolioSettingsHref()}>
        Shared by every project: Autopilot, push channels, how often pings go out, the app address <span aria-hidden="true">›</span>
      </a>
    </section>
  );
}

/** One row's fields, its read-back, its Yes and its refusal. */
function RowEditor({ row, project, onSaved }: { row: RoomRow; project: FullProject; onSaved: (words: string, undo: (() => Promise<unknown>) | null) => void }) {
  switch (row) {
    case "name":
      return <NameEditor project={project} onSaved={onSaved} />;
    case "instructions":
      return <InstructionsEditor project={project} onSaved={onSaved} />;
    case "repository":
      return <RepositoryEditor project={project} onSaved={onSaved} />;
    case "review":
      return <ReviewEditor project={project} onSaved={onSaved} />;
    case "push":
      return <PushEditor project={project} onSaved={onSaved} />;
    case "caps":
      return <CapsEditor project={project} onSaved={onSaved} />;
    case "look":
      return <LookEditor project={project} onSaved={onSaved} />;
    case "icon":
      return <IconEditor project={project} onSaved={onSaved} />;
    case "links":
      return <PlacesEditor project={project} onSaved={onSaved} />;
  }
}

export type Saved = (words: string, undo: (() => Promise<unknown>) | null) => void;

/**
 * The save path every row shares: Save reads the change back, Yes writes it
 * through `write`, and the row closes with Undo (`write` with the old value).
 */
export function useRowSave<D>(before: D, onSaved: Saved) {
  const { run, busy, error } = useWrite();
  const source = useSource();
  const [asking, setAsking] = useState<{ draft: D; lines: string[] } | null>(null);
  const [nothing, setNothing] = useState(false);
  return {
    busy,
    error,
    asking,
    nothing,
    cancel: () => setAsking(null),
    propose: (draft: D, lines: string[]) => {
      setNothing(lines.length === 0);
      setAsking(lines.length ? { draft, lines } : null);
    },
    /** Writes the read-back change; true once it is saved, false when nothing was asked or the write was refused. */
    confirm: async (write: (s: OperatorSource, value: D, from: D) => Promise<unknown>): Promise<boolean> => {
      if (!asking) return false;
      const { draft, lines } = asking;
      const ok = await run((s) => write(s, draft, before).then(() => true));
      if (!ok) return false;
      setAsking(null);
      onSaved(lines.join("; "), () => write(source, before, draft));
      return true;
    }
  };
}

/** What Confirm shows of a row's save. */
interface SaveView {
  busy: boolean;
  error: Error | null;
  asking: { lines: string[] } | null;
  nothing: boolean;
  cancel: () => void;
}

export function Confirm({ save, label, children }: { save: SaveView; label: string; children?: ReactNode }) {
  return (
    <>
      {save.nothing && <p className="t-small" role="status">Nothing changed.</p>}
      {save.asking ? (
        <div className="settings-readback stack" role="group" aria-label="Check the change">
          <ul className="t-small" aria-live="polite">
            {save.asking.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <div className="row">
            <button type="submit" className="btn btn-primary" disabled={save.busy} data-confirm>
              Yes, {label.toLowerCase()}
            </button>
            <button type="button" className="btn btn-quiet" onClick={save.cancel}>
              Change it
            </button>
          </div>
        </div>
      ) : (
        <div className="row">
          <button type="submit" className="btn" disabled={save.busy}>
            {label}
          </button>
          {children}
        </div>
      )}
      {save.error && (
        <p className="t-small settings-problem" role="alert">
          {save.error.message}
        </p>
      )}
    </>
  );
}

/** A row's form: the first submit proposes (read-back), the second (Yes) writes. */
export function RowForm({ save, onPropose, onConfirm, children }: { save: { asking: unknown; cancel: () => void }; onPropose: () => void; onConfirm: () => void; children: ReactNode }) {
  return (
    <form
      className="stack"
      // A change after the read-back takes the read-back away: Yes only ever saves what was read back.
      onChange={() => {
        if (save.asking) save.cancel();
      }}
      // The row names a refusal itself (design §3.3), so the browser's own bubbles stay out.
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (save.asking) onConfirm();
        else onPropose();
      }}
    >
      {children}
    </form>
  );
}

function NameEditor({ project, onSaved }: { project: FullProject; onSaved: Saved }) {
  const [title, setTitle] = useState(project.title);
  const save = useRowSave(project.title, onSaved);
  const write = (s: OperatorSource, value: string) => s.renameProject(project.slug, value);
  return (
    <>
      <RowForm save={save} onPropose={() => save.propose(title, readBack([{ label: "Name", before: project.title, after: title.replace(/\s+/g, " ").trim() }]))} onConfirm={() => void save.confirm(write)}>
        <label className="stack">
          <span className="t-label">Name</span>
          <input id={fieldDomId("name", "name")} className="field" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <p className="t-small">Link name: {project.slug} (stays the same, so old links keep working).</p>
        <Confirm save={save} label="Save" />
      </RowForm>
    </>
  );
}

function InstructionsEditor({ project, onSaved }: { project: FullProject; onSaved: Saved }) {
  const before = project.settings.instructions ?? "";
  const [text, setText] = useState(before);
  const save = useRowSave(before, onSaved);
  const write = (s: OperatorSource, value: string) => s.updateSettings!(project.slug, { instructions: value });
  const over = text.trim().length > INSTRUCTIONS_MAX;
  return (
    <>
      <RowForm save={save} onPropose={() => !over && save.propose(text.trim(), readBack([{ label: "Standing instructions", before, after: text.trim() }]))} onConfirm={() => void save.confirm(write)}>
        <label className="stack">
          <span className="t-label">What every worker in this project is told</span>
          <textarea id={fieldDomId("instructions", "text")} className="field" rows={5} value={text} onChange={(e) => setText(e.target.value)} aria-invalid={over || undefined} aria-describedby="settings-instructions-count" />
        </label>
        <p id="settings-instructions-count" className="t-small" role={over ? "alert" : undefined}>
          {text.trim().length.toLocaleString("en-US")} of {INSTRUCTIONS_MAX.toLocaleString("en-US")} characters. Workers also read {project.memoryIndex}.
        </p>
        <Unsupported project={project} verb="updateSettings">
          <Confirm save={save} label="Save" />
        </Unsupported>
      </RowForm>
    </>
  );
}

function RepositoryEditor({ project, onSaved }: { project: FullProject; onSaved: Saved }) {
  const before = { repoPath: project.repoPath, memoryIndex: project.memoryIndex };
  const [draft, setDraft] = useState(before);
  const save = useRowSave(before, onSaved);
  const running = project.tasks.filter((t) => t.status === "running").length;
  const write = (s: OperatorSource, value: typeof before, from: typeof before) =>
    s.moveProject!(project.slug, {
      ...(value.repoPath.trim() !== from.repoPath ? { repoPath: value.repoPath.trim() } : {}),
      ...(value.memoryIndex.trim() !== from.memoryIndex ? { memoryIndex: value.memoryIndex.trim() } : {})
    });
  const lines = () =>
    readBack([
      { label: "Folder", before: before.repoPath, after: draft.repoPath.trim() },
      { label: "Memory index", before: before.memoryIndex, after: draft.memoryIndex.trim() }
    ]);
  return (
    <>
      <RowForm save={save} onPropose={() => save.propose({ repoPath: draft.repoPath.trim(), memoryIndex: draft.memoryIndex.trim() }, lines())} onConfirm={() => void save.confirm(write)}>
        <label className="stack">
          <span className="t-label">Folder on the host</span>
          <input id={fieldDomId("repository", "folder")} className="field" value={draft.repoPath} spellCheck={false} autoCapitalize="off" onChange={(e) => setDraft((d) => ({ ...d, repoPath: e.target.value }))} />
        </label>
        <label className="stack">
          <span className="t-label">Memory index, inside the folder</span>
          <input id={fieldDomId("repository", "index")} className="field" value={draft.memoryIndex} spellCheck={false} autoCapitalize="off" onChange={(e) => setDraft((d) => ({ ...d, memoryIndex: e.target.value }))} />
        </label>
        <p className="t-small">
          {running > 0 ? `The folder can't move while a worker runs (${running} running now). The memory index can change.` : "Moving points the project at another folder; it moves no files."}
        </p>
        <Unsupported project={project} verb="moveProject">
          <Confirm save={save} label="Save" />
        </Unsupported>
      </RowForm>
    </>
  );
}

function ReviewEditor({ project, onSaved }: { project: FullProject; onSaved: Saved }) {
  const before = project.settings.reviewSkill ?? "auto";
  const [auto, setAuto] = useState(before === "auto");
  const [skill, setSkill] = useState(before === "auto" ? "" : before);
  const save = useRowSave(before, onSaved);
  const write = (s: OperatorSource, value: string) => s.updateSettings!(project.slug, { reviewSkill: value });
  const after = auto ? "auto" : skill.trim();
  return (
    <>
      <RowForm save={save} onPropose={() => save.propose(after, readBack([{ label: "Review skill", before, after }]))} onConfirm={() => void save.confirm(write)}>
        <fieldset id={fieldDomId("review", "choice")} className="stack settings-choices" tabIndex={-1}>
          <legend className="t-label">Which review every pull request passes</legend>
          <label className="row">
            <input type="radio" name="review" checked={auto} onChange={() => setAuto(true)} /> Automatic: the coding agent's own review, else arcadia-code-review
          </label>
          <label className="row">
            <input type="radio" name="review" checked={!auto} onChange={() => setAuto(false)} /> A skill, or a .md procedure in the repository
          </label>
        </fieldset>
        {!auto && (
          <label className="stack">
            <span className="t-label">Skill name or repo-relative .md path</span>
            <input id={fieldDomId("review", "skill")} className="field" value={skill} spellCheck={false} autoCapitalize="off" placeholder="code-review" onChange={(e) => setSkill(e.target.value)} />
          </label>
        )}
        <p className="t-small">Every pull request is reviewed before merge. This changes which review, never whether.</p>
        <Unsupported project={project} verb="updateSettings">
          <Confirm save={save} label="Save" />
        </Unsupported>
      </RowForm>
    </>
  );
}

function PushEditor({ project, onSaved }: { project: FullProject; onSaved: Saved }) {
  const before: RoomPush = project.settings.push ?? "follow";
  const [mode, setMode] = useState<"follow" | "quiet" | "pick">(Array.isArray(before) ? "pick" : before);
  const [picked, setPicked] = useState<PushChannel[]>(Array.isArray(before) ? before : []);
  const save = useRowSave(before, onSaved);
  const write = (s: OperatorSource, value: RoomPush) => s.updateSettings!(project.slug, { push: value });
  const after: RoomPush = mode === "pick" ? PUSH_CHANNELS.filter((c) => picked.includes(c)) : mode;
  return (
    <>
      <RowForm save={save} onPropose={() => save.propose(after, readBack([{ label: "Push channels", before: pushWords(before), after: pushWords(after) }]))} onConfirm={() => void save.confirm(write)}>
        <fieldset id={fieldDomId("push", "choice")} className="stack settings-choices" tabIndex={-1}>
          <legend className="t-label">Pings for this project's cards</legend>
          <label className="row">
            <input type="radio" name="push" checked={mode === "follow"} onChange={() => setMode("follow")} /> Follow the portfolio: every channel that is on
          </label>
          <label className="row">
            <input type="radio" name="push" checked={mode === "quiet"} onChange={() => setMode("quiet")} /> Quiet: no pings; cards still wait in the app
          </label>
          <label className="row">
            <input type="radio" name="push" checked={mode === "pick"} onChange={() => setMode("pick")} /> Only the channels picked here
          </label>
        </fieldset>
        {mode === "pick" && (
          <fieldset className="stack settings-choices">
            <legend className="t-label">Channels</legend>
            {PUSH_CHANNELS.map((c) => (
              <label key={c} className="row">
                <input id={fieldDomId("push", c)} type="checkbox" checked={picked.includes(c)} onChange={(e) => setPicked((now) => (e.target.checked ? [...now, c] : now.filter((x) => x !== c)))} /> {CHANNEL_WORD[c]}
              </label>
            ))}
          </fieldset>
        )}
        <p className="t-small">
          The channels themselves (servers, topics, keys) are set up once for every project.{" "}
          <a className="ref" href={portfolioSettingsHref("push")}>
            Set up channels <span aria-hidden="true">›</span>
          </a>
        </p>
        <Unsupported project={project} verb="updateSettings">
          <Confirm save={save} label="Save" />
        </Unsupported>
      </RowForm>
    </>
  );
}

type Caps = { maxConcurrent: number; maxStartsPerDay: number; maxAttempts: number; stallMinutes?: number; maxRunMinutes?: number; autoMode: boolean; paused: boolean; timeZone?: string };

const CAPS_NUMBERS = [
  { field: "at-once", key: "maxConcurrent", label: "At once", unit: "workers" },
  { field: "starts", key: "maxStartsPerDay", label: "Starts a day", unit: "starts" },
  { field: "tries", key: "maxAttempts", label: "Tries per task", unit: "tries" },
  { field: "quiet", key: "stallMinutes", label: "Quiet minutes before a worker is stopped", unit: "minutes" },
  { field: "longest", key: "maxRunMinutes", label: "Longest run", unit: "minutes" }
] as const;

function CapsEditor({ project, onSaved }: { project: FullProject; onSaved: Saved }) {
  const s = project.settings;
  const before: Caps = { maxConcurrent: s.maxConcurrent, maxStartsPerDay: s.maxStartsPerDay, maxAttempts: s.maxAttempts, stallMinutes: s.stallMinutes, maxRunMinutes: s.maxRunMinutes, autoMode: s.autoMode !== false, paused: s.paused, timeZone: s.timeZone };
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(CAPS_NUMBERS.map((n) => [n.key, before[n.key] === undefined ? "" : String(before[n.key])])));
  const [autoMode, setAutoMode] = useState(before.autoMode);
  const [paused, setPaused] = useState(before.paused);
  const [zone, setZone] = useState(before.timeZone ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const save = useRowSave(before, onSaved);
  const write = (src: OperatorSource, value: Caps, from: Caps) => {
    const patch: Record<string, unknown> = {};
    for (const key of Object.keys(value) as (keyof Caps)[]) if (value[key] !== undefined && value[key] !== from[key]) patch[key] = value[key];
    return Object.keys(patch).length ? src.updateSettings!(project.slug, patch) : Promise.resolve(project.settings);
  };
  const propose = () => {
    const after: Caps = { ...before, autoMode, paused, timeZone: zone.trim() || before.timeZone };
    for (const n of CAPS_NUMBERS) {
      const raw = draft[n.key].trim();
      if (raw === "" && before[n.key] === undefined) continue;
      const v = Number(raw);
      if (!Number.isInteger(v) || v < 1) {
        setProblem(`${n.label} must be a whole number of at least 1.`);
        return;
      }
      after[n.key] = v;
    }
    setProblem(null);
    save.propose(
      after,
      readBack([
        ...CAPS_NUMBERS.map((n) => ({ label: n.label, before: before[n.key], after: after[n.key] })),
        { label: "Routine asks approved without a card", before: before.autoMode, after: after.autoMode },
        { label: "Paused", before: before.paused, after: after.paused },
        { label: "Day starts at midnight in", before: before.timeZone, after: after.timeZone }
      ])
    );
  };
  return (
    <>
      <RowForm save={save} onPropose={propose} onConfirm={() => void save.confirm(write)}>
        {CAPS_NUMBERS.map((n) => (
          <label key={n.key} className="row settings-number">
            <span className="grow">{n.label}</span>
            <input id={fieldDomId("caps", n.field)} className="field" type="number" inputMode="numeric" min={1} step={1} value={draft[n.key]} onChange={(e) => setDraft((d) => ({ ...d, [n.key]: e.target.value }))} aria-describedby={`settings-unit-${n.field}`} />
            <span id={`settings-unit-${n.field}`} className="t-small">{n.unit}</span>
          </label>
        ))}
        <label className="row">
          <input id={fieldDomId("caps", "auto")} type="checkbox" checked={autoMode} onChange={(e) => setAutoMode(e.target.checked)} /> Routine asks approved without a card
        </label>
        <label className="row">
          <input id={fieldDomId("caps", "pause")} type="checkbox" checked={paused} onChange={(e) => setPaused(e.target.checked)} /> Pause this project: Autopilot starts nothing new
        </label>
        <label className="stack">
          <span className="t-label">Day starts at midnight in (time zone)</span>
          <input id={fieldDomId("caps", "day")} className="field" value={zone} spellCheck={false} autoCapitalize="off" placeholder="America/Los_Angeles" onChange={(e) => setZone(e.target.value)} />
        </label>
        {problem && (
          <p className="t-small settings-problem" role="alert">
            {problem}
          </p>
        )}
        <Unsupported project={project} verb="updateSettings">
          <Confirm save={save} label="Save" />
        </Unsupported>
      </RowForm>
    </>
  );
}

/**
 * The room's look (DESIGN.md §4): one accent and one mark, with a live
 * preview of the room's header. Every accent is safe to pick: the rooms
 * derive their text and fills from it so they pass contrast in light and dark
 * (design/brand.ts, checked in tests). An accent near a status hue is warned
 * about, as New project does.
 */
function LookEditor({ project, onSaved }: { project: FullProject; onSaved: Saved }) {
  const before = lookOf(project.brand);
  const [accent, setAccent] = useState(before.accent || BRAND_SWATCHES[4].hex);
  const [mark, setMark] = useState(before.mark);
  // The room's own drawn mark, when its theme names one (now, or kept beside an emoji that replaced it).
  const drawn = project.brand?.mark.kind === "path" ? project.brand.mark : null;
  const offered = MARK_CHOICES.some((m) => m.mark === mark) || mark === "" || mark === DRAWN_MARK;
  const [own, setOwn] = useState(offered ? "" : mark);
  const ownOk = markIssue(own) === null;
  // Undo puts the old theme back; a room that had none has nothing to put back (the file stays, with the new look).
  const save = useRowSave(before, before.accent ? onSaved : (words) => onSaved(words, null));
  const write = (s: OperatorSource, value: ThemeInput) => s.setTheme!(project.slug, value);
  const after: ThemeInput = { accent: accent.toLowerCase(), mark };
  const preview: Brand = { name: project.title, accent: after.accent, tintAlpha: project.brand?.tintAlpha ?? 0.06, mark: mark === DRAWN_MARK && drawn ? drawn : { kind: "emoji", value: mark || project.title.charAt(0).toUpperCase() } };
  const clash = statusHueClash(after.accent);
  const swatchName = (hex: string) => BRAND_SWATCHES.find((s) => s.hex === hex)?.name ?? hex;
  const markName = (m: string) => (m === DRAWN_MARK ? "drawn mark" : m ? (MARK_CHOICES.find((c) => c.mark === m)?.name ?? m) : "first letter");
  return (
    <>
      <RowForm
        save={save}
        onPropose={() =>
          ownOk &&
          save.propose(
            after,
            readBack([
              { label: "Colour", before: before.accent ? swatchName(before.accent) : undefined, after: swatchName(after.accent) },
              { label: "Mark", before: before.accent ? markName(before.mark) : undefined, after: markName(after.mark) }
            ])
          )
        }
        onConfirm={() => void save.confirm(write)}
      >
        <fieldset id={fieldDomId("look", "colour")} className="stack settings-choices" tabIndex={-1}>
          <legend className="t-label">Colour</legend>
          <div className="swatches">
            {BRAND_SWATCHES.map((s) => (
              <label key={s.hex} className="swatch" style={{ ["--swatch" as string]: s.hex }}>
                <input type="radio" name="look-accent" value={s.hex} checked={accent === s.hex} onChange={() => setAccent(s.hex)} />
                <span className="swatch-dot" aria-hidden="true" />
                <span className="t-small">{s.name}</span>
              </label>
            ))}
          </div>
          <label className="row">
            <span className="t-small">Or any colour</span>
            <input type="color" className="look-colour" value={accent} onChange={(e) => setAccent(e.target.value.toLowerCase())} />
          </label>
          {clash && (
            <p className="t-small" role="status">
              This colour sits close to the "{clash}" status colour, so the room could look like a status. A hue further round the wheel reads more clearly.
            </p>
          )}
        </fieldset>
        <fieldset id={fieldDomId("look", "mark")} className="stack settings-choices" tabIndex={-1}>
          <legend className="t-label">Mark</legend>
          <div className="marks">
            {drawn && (
              <label className="mark-choice" title="Its own drawn mark">
                <input
                  type="radio"
                  name="look-mark"
                  value={DRAWN_MARK}
                  checked={mark === DRAWN_MARK}
                  onChange={() => {
                    setOwn("");
                    setMark(DRAWN_MARK);
                  }}
                  aria-label="its own drawn mark"
                />
                <Mark brand={{ ...project.brand!, mark: drawn }} size="sm" fallback={project.title} decorative />
              </label>
            )}
            {MARK_CHOICES.map((m) => (
              <label key={m.mark} className="mark-choice" title={m.name}>
                <input
                  type="radio"
                  name="look-mark"
                  value={m.mark}
                  checked={mark === m.mark}
                  onChange={() => {
                    setOwn("");
                    setMark(m.mark);
                  }}
                  aria-label={m.name}
                />
                <span aria-hidden="true">{m.mark}</span>
              </label>
            ))}
            <label className="mark-choice" title="First letter of the name">
              <input
                type="radio"
                name="look-mark"
                value=""
                checked={mark === "" && own === ""}
                onChange={() => {
                  setOwn("");
                  setMark("");
                }}
                aria-label="first letter of the name"
              />
              <span aria-hidden="true">{project.title.charAt(0).toUpperCase()}</span>
            </label>
          </div>
          <label className="row" style={{ flexWrap: "wrap" }}>
            <span className="t-small">Or type your own emoji</span>
            <input
              className="field mark-own"
              value={own}
              maxLength={32}
              onChange={(e) => {
                const value = e.target.value;
                setOwn(value);
                if (value.trim() && markIssue(value) === null) setMark(value.trim());
              }}
              aria-invalid={!ownOk || undefined}
              aria-describedby="look-mark-help"
            />
            <span id="look-mark-help" className="t-small" role="status">
              {ownOk ? "" : "Just one emoji, please."}
            </span>
          </label>
        </fieldset>
        <Scope kind="project" brand={preview} className="panel look-preview">
          <span className="t-label">Preview of the room's header</span>
          <div className="row">
            <Mark brand={preview} size="lg" fallback={project.title} />
            <span className="t-title grow">{project.title}</span>
            <span className="btn btn-primary" aria-hidden="true">
              Open
            </span>
          </div>
        </Scope>
        <p className="t-small">Saved in the project's folder, docs/design/theme.json, so the look travels with the repository.</p>
        <Unsupported project={project} verb="setTheme">
          <Confirm save={save} label="Save" />
        </Unsupported>
      </RowForm>
    </>
  );
}

/**
 * The Project's own app icon (server/projectIcon.ts): automatic (the first
 * found in its folder), one of the icons found, any other image file inside
 * the folder, or none, which keeps the room's own mark. Arcadia only reads
 * the file; nothing in the folder changes.
 */
function IconEditor({ project, onSaved }: { project: FullProject; onSaved: Saved }) {
  const before = project.settings.icon?.trim() || ICON_AUTO;
  const icons = useRead(`icons:${project.slug}`, (s) => (s.projectIcons ? s.projectIcons(project.slug) : Promise.resolve(null)));
  const found = icons.data?.found ?? [];
  // A file chosen before shows in the field; picking a radio clears it.
  const custom = before !== ICON_AUTO && before !== ICON_NONE;
  const [choice, setChoice] = useState(custom ? "" : before);
  const [path, setPath] = useState(custom ? before : "");
  const after = path.trim() || choice;
  const is = (v: string) => after === v;
  const save = useRowSave(before, onSaved);
  const write = (s: OperatorSource, value: string) => s.updateSettings!(project.slug, { icon: value });
  const word = (v: string) => (v === ICON_AUTO ? "automatic" : v === ICON_NONE ? "none, the room's mark" : v);
  const pick = (v: string) => {
    setPath("");
    setChoice(v);
  };
  return (
    <>
      <RowForm save={save} onPropose={() => !!after && save.propose(after, readBack([{ label: "App icon", before: word(before), after: word(after) }]))} onConfirm={() => void save.confirm(write)}>
        <fieldset id={fieldDomId("icon", "choice")} className="stack settings-choices" tabIndex={-1}>
          <legend className="t-label">Which icon the rooms show for {project.title}</legend>
          <label className="row">
            <input type="radio" name="icon" checked={is(ICON_AUTO)} onChange={() => pick(ICON_AUTO)} /> Automatic: the first app icon found in its folder
            {found[0] ? ` (${found[0].path})` : icons.state === "reading" ? "" : " (none found)"}
          </label>
          {found.map((f) => (
            <label key={f.path} className="row icon-choice">
              <input type="radio" name="icon" checked={is(f.path)} onChange={() => pick(f.path)} />
              <Mark brand={project.brand} size="lg" fallback={project.title} icon={f.url} decorative />
              <span className="t-small icon-path">{f.path}</span>
            </label>
          ))}
          <label className="row">
            <input type="radio" name="icon" checked={is(ICON_NONE)} onChange={() => pick(ICON_NONE)} /> None: keep the room's own mark and colour
          </label>
        </fieldset>
        <label className="stack">
          <span className="t-label">Or another image file inside the folder</span>
          <input
            id={fieldDomId("icon", "path")}
            className="field"
            value={path}
            spellCheck={false}
            autoCapitalize="off"
            placeholder="public/icon.png"
            onChange={(e) => setPath(e.target.value)}
          />
        </label>
        <p className="t-small">A .png, .jpg, .webp, .gif, .svg or .ico file inside the project's folder, at most 256 KB. Arcadia only reads it. If it can't be read, the room keeps its own mark.</p>
        <Unsupported project={project} verb="updateSettings">
          <Confirm save={save} label="Save" />
        </Unsupported>
      </RowForm>
    </>
  );
}

/** A host whose loop lacks a verb says so in the row, instead of a Save that can only fail. */
function Unsupported({ verb, children }: { project: FullProject; verb: "updateSettings" | "moveProject" | "setTheme"; children: ReactNode }) {
  const source = useSource();
  if (typeof source[verb] !== "function") return <p className="t-small settings-problem">This host's loop can't change this from the app yet; update the Arcadia checkout.</p>;
  return <>{children}</>;
}

export function SourceMark({ source }: { source: RowSource }) {
  return (
    <svg className="glyph sz-sm settings-mark" viewBox="0 0 16 16" aria-hidden="true" data-source={source}>
      {source === "set" ? <circle cx="8" cy="8" r="4" fill="currentColor" /> : <circle cx="8" cy="8" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.4" />}
    </svg>
  );
}

export function Chevron({ open }: { open: boolean }) {
  return (
    <svg className="glyph sz-sm" viewBox="0 0 16 16" aria-hidden="true">
      <path d={open ? "M4 6 L8 10 L12 6" : "M6 4 L10 8 L6 12"} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
