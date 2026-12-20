/**
 * New project: five short questions, one per screen, then one press makes it
 * (UX-VISION.md: simple enough for a child, usable eyes closed).
 *
 *   1 Choose a folder      a folder on the Mac (browse, paste a path, or make one)
 *   2 What's it called?     the name, and a short name made from it
 *   3 How should it look?   a colour and a mark (DESIGN.md §4), seen live
 *   4 What's it for?        one sentence, optional; Rowan reads it first
 *   5 Make it               what will happen, git and GitHub, then one press
 *
 * Nothing is written until the last press. Each screen's heading takes focus
 * and is announced, so a screen reader or voice user always hears where they are.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Brand, FolderEntry, FolderFacts, NewProjectReport } from "../contract/operator.ts";
import { BRAND_SWATCHES, MARK_CHOICES, SLUG_RE, folderNameIssue, githubFrom, markIssue, slugFrom } from "../contract/newProject.ts";
import { useRead, useWrite } from "../client/data.tsx";
import { go, href, parse } from "../client/router.ts";
import { Mark } from "../components/Mark.tsx";
import { Route } from "../components/Route.tsx";
import { Scope } from "../components/Scope.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { Failed, Reading } from "../components/Reading.tsx";
import type { Status } from "../contract/operator.ts";
import { useHoldReload } from "../client/reloadHolds.ts";
import { coordinatorName } from "../contract/personaNames.ts";

const STEPS = ["Choose a folder on your Mac", "What's it called?", "How should it look?", "What's it for?", "Ready to make it"] as const;

const EMPTY_PICKER = { path: "", typed: "", newName: "", making: false, pasting: false };

export interface Draft {
  /** The folder picked, or the folder a new one goes in. */
  folder: FolderFacts | null;
  /** A new folder's name, made in `folder` at the last press. */
  makeFolder: string | null;
  title: string;
  slug: string;
  /** The operator changed the short name by hand: it stops following the name. */
  slugEdited: boolean;
  /** The operator typed the name: picking another folder keeps it. */
  titleEdited: boolean;
  /** The operator chose a colour or mark: picking another folder keeps them. */
  lookEdited: boolean;
  accent: string;
  mark: string;
  goal: string;
  startGit: boolean;
  github: string;
}

export const EMPTY_DRAFT: Draft = {
  folder: null,
  makeFolder: null,
  title: "",
  slug: "",
  slugEdited: false,
  titleEdited: false,
  lookEdited: false,
  accent: BRAND_SWATCHES[4].hex,
  mark: MARK_CHOICES[0].mark,
  goal: "",
  startGit: true,
  github: ""
};

/**
 * The draft once a folder is picked: its own name, short name and theme fill
 * whatever the operator hasn't chosen yet. Going back to change the folder
 * keeps every choice they made.
 */
export function pickFolder(draft: Draft, folder: FolderFacts, makeFolder: string | null): Draft {
  const name = makeFolder ?? folder.name;
  const title = draft.titleEdited ? draft.title : makeFolder ? titleFrom(makeFolder) : (folder.theme?.name ?? folder.suggestion.title);
  const theme = !makeFolder ? folder.theme : null;
  const hasRemote = !makeFolder && !!(folder.git.github || folder.git.remote);
  return {
    ...draft,
    folder,
    makeFolder,
    title,
    slug: draft.slugEdited ? draft.slug : draft.titleEdited ? slugFrom(title) : slugFrom(name),
    // A look the operator didn't choose comes from this folder's theme, or starts fresh.
    accent: draft.lookEdited ? draft.accent : (theme?.accent ?? EMPTY_DRAFT.accent),
    mark: draft.lookEdited ? draft.mark : theme?.mark && markIssue(theme.mark) === null ? theme.mark : EMPTY_DRAFT.mark,
    github: hasRemote ? "" : draft.github
  };
}

function titleFrom(name: string): string {
  return name
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => (/[A-Z]/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

/** Why the name screen can't go on yet, or null. */
export function nameProblem(draft: Draft, taken: { slug: string; title: string }[]): string | null {
  if (!draft.title.trim()) return "Give it a name.";
  if (draft.title.trim().length > 80) return "That name is too long; keep it under 80 letters.";
  if (!SLUG_RE.test(draft.slug)) return "The short name can use only small letters, numbers and dashes.";
  const clash = taken.find((p) => p.slug === draft.slug);
  if (clash) return `${clash.title} already uses the short name ${draft.slug}. Change it below.`;
  return null;
}

export function previewBrand(draft: Draft): Brand {
  const title = draft.title.trim() || "New project";
  return { name: title, accent: draft.accent, tintAlpha: 0.06, mark: { kind: "emoji", value: draft.mark || title.charAt(0).toUpperCase() } };
}

/** What the last press will do, in order, as the operator will read it. */
export function plan(draft: Draft): string[] {
  const f = draft.folder;
  if (!f) return [];
  const where = draft.makeFolder ? `${f.shown}/${draft.makeFolder}` : f.shown;
  const repo = !draft.makeFolder && f.git.repo;
  const hasRemote = !draft.makeFolder && !!(f.git.github || f.git.remote);
  const github = githubFrom(draft.github);
  return [
    ...(draft.makeFolder ? [`Make the folder ${where}.`] : []),
    ...(!repo && draft.startGit ? ["Start a git repository in it."] : []),
    ...((repo || draft.startGit) && !hasRemote && github ? [`Connect it to github.com/${github}.`] : []),
    !draft.makeFolder && f.theme ? "Replace its colour and mark in docs/design/theme.json with your choice." : "Save its colour and mark in docs/design/theme.json.",
    `Register ${draft.title.trim()} with Arcadia.`,
    !draft.makeFolder && f.hasIndex ? "Keep its memory index, docs/INDEX.md." : "Start its memory index, docs/INDEX.md.",
    "Put it on the Focus Board.",
    `Open its room, where you talk with ${coordinatorName()}.`
  ];
}

/** The shell owns the in-memory draft so stepping out of setup and going Forward restores it. */
export function useNewProject(active: boolean) {
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [picker, setPicker] = useState(EMPTY_PICKER);
  const [made, setMade] = useState<NewProjectReport | null>(null);
  const session = useRef<number | null>(null);
  const submitting = useRef(false);
  const submittedSession = useRef<number | null>(null);
  const write = useWrite();
  const dirty = !made && (draft !== EMPTY_DRAFT || !!picker.typed.trim() || !!picker.newName.trim());

  useHoldReload("new-project", dirty || write.busy);

  useLayoutEffect(() => {
    if (!active) return;
    const restore = () => {
      if (parse(window.location.hash).name !== "new") return;
      const entry = window.history.state?.arcadiaNewProject;
      if (session.current !== null && entry?.session === session.current) {
        setStep(entry.step);
        return;
      }
      // Old entries after Cancel, and fresh visits, start at the folder picker.
      session.current = Math.random();
      window.history.replaceState({ ...window.history.state, arcadiaNewProject: { session: session.current, step: 0 } }, "");
      setDraft(EMPTY_DRAFT);
      setPicker(EMPTY_PICKER);
      setMade(null);
      setStep(0);
    };
    restore();
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [active]);

  const advance = (next: number) => {
    if (window.history.state?.arcadiaNewProject?.step === next) return;
    window.history.pushState({ ...window.history.state, arcadiaNewProject: { session: session.current, step: next } }, "");
    setStep(next);
  };
  const discard = () => {
    session.current = null;
    setDraft(EMPTY_DRAFT);
    setPicker(EMPTY_PICKER);
    go({ name: "portfolio" });
  };
  const make = async () => {
    if (!draft.folder || submitting.current || made) return;
    const f = draft.folder;
    const hasRemote = !draft.makeFolder && !!(f.git.github || f.git.remote);
    const githubUsed = ((!draft.makeFolder && f.git.repo) || draft.startGit) && !hasRemote;
    const github = githubFrom(draft.github);
    if (githubUsed && draft.github.trim() && !github) return;

    submitting.current = true;
    const owner = session.current;
    submittedSession.current = owner;
    try {
      const report = await write.run((s) => {
        if (!s.createProject) return Promise.reject(new Error("This app can't make projects here."));
        return s.createProject({
          path: f.path,
          makeFolder: draft.makeFolder,
          title: draft.title.trim(),
          slug: draft.slug,
          accent: draft.accent,
          mark: draft.mark,
          goal: draft.goal.trim(),
          startGit: draft.startGit,
          github: githubUsed ? github : null
        });
      });
      if (report && session.current === owner) setMade(report);
    } finally {
      submitting.current = false;
    }
  };
  return {
    step: draft.folder ? step : 0, draft, setDraft, picker, setPicker, made, dirty, discard, advance, make,
    busy: write.busy, error: submittedSession.current === session.current ? write.error : null
  };
}

export function NewProject({ setup }: { setup: ReturnType<typeof useNewProject> }) {
  const { step, draft, setDraft, picker, setPicker, made, dirty, discard, advance, make, busy, error } = setup;
  const heading = useRef<HTMLHeadingElement>(null);
  const discardDialog = useRef<HTMLDialogElement>(null);
  const back = () => window.history.back();

  useEffect(() => {
    // The screen's own field takes focus when it has one (its question is announced from the heading); otherwise the heading does.
    const field = heading.current?.closest(".new-project")?.querySelector<HTMLElement>("[data-autofocus]");
    (field ?? heading.current)?.focus();
  }, [step, made]);

  const stops = STEPS.map((title, i): { status: Status; title: string } => ({ title, status: made || i < step ? "done" : i === step ? "working" : "idle" }));
  const title = made ? `${made.title} is ready` : STEPS[step];
  const brand = draft.folder && step >= 2 ? previewBrand(draft) : null;

  return (
    <Scope kind="project" brand={made ? previewBrand(draft) : brand} className="new-project stack-group">
      <header className="panel stack new-project-head">
        {!made && <p className="t-label new-project-progress" aria-hidden="true">Step {step + 1} of {STEPS.length}</p>}
        <div className="row">
          <h1 className="t-title grow" ref={heading} tabIndex={-1} aria-live="polite">
            <span className="sr-only">{made ? "New project made: " : `New project, step ${step + 1} of ${STEPS.length}: `}</span>
            {title}
          </h1>
          {!made && (
            <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => dirty ? discardDialog.current?.showModal() : discard()}>
              Cancel
            </button>
          )}
        </div>
        <Route stops={stops} label="New project" />
      </header>
      <dialog className="panel new-project-discard" ref={discardDialog} aria-labelledby="discard-project-title" aria-describedby="discard-project-help">
        <div className="stack">
          <h2 className="t-heading" id="discard-project-title">Discard this setup?</h2>
          <p id="discard-project-help">Your folder choice and edits will be cleared.</p>
          <div className="row new-project-nav">
            <button type="button" className="btn" onClick={() => discardDialog.current?.close()}>Keep editing</button>
            <button type="button" className="btn btn-primary" onClick={() => { discardDialog.current?.close(); discard(); }}>Discard setup</button>
          </div>
        </div>
      </dialog>
      {made ? (
        <Made report={made} />
      ) : step === 0 ? (
        <WhereStep
          picker={picker}
          setPicker={setPicker}
          onPick={(folder, makeFolder) => {
            setDraft((d) => pickFolder(d, folder, makeFolder));
            advance(1);
          }}
        />
      ) : step === 1 ? (
        <NameStep draft={draft} setDraft={setDraft} back={back} next={() => advance(2)} />
      ) : step === 2 ? (
        <LookStep draft={draft} setDraft={setDraft} back={back} next={() => advance(3)} />
      ) : step === 3 ? (
        <GoalStep draft={draft} setDraft={setDraft} back={back} next={() => advance(4)} />
      ) : (
        <MakeStep draft={draft} setDraft={setDraft} jump={advance} back={back} make={make} busy={busy} error={error} />
      )}
    </Scope>
  );
}

/** Back and Next, the same place on every screen. Next is the form's submit, so Enter goes on too. */
function Nav({ back, nextLabel = "Next", disabled = false }: { back?: () => void; nextLabel?: string; disabled?: boolean }) {
  return (
    <div className="row new-project-nav">
      {back && (
        <button type="button" className="btn btn-large" onClick={back}>
          Back
        </button>
      )}
      <span className="grow" />
      <button type="submit" className="btn btn-primary btn-large" disabled={disabled}>
        {nextLabel}
      </button>
    </div>
  );
}

function FolderFactsLine({ folder }: { folder: FolderFacts }) {
  const facts: string[] = [];
  if (folder.project) facts.push(`Already the project ${folder.project.title}`);
  else if (folder.git.github) facts.push(`Git, on GitHub as ${folder.git.github}`);
  else if (folder.git.remote) facts.push("Git, with a remote that isn't GitHub");
  else if (folder.git.repo) facts.push("Git, not on GitHub yet");
  else facts.push("Not a git repository yet");
  if (folder.theme) facts.push("has a theme");
  if (folder.hasIndex) facts.push("has docs/INDEX.md");
  return <p className="t-small" style={{ margin: 0 }}>{facts.join(" · ")}</p>;
}

function WhereStep({ picker, setPicker, onPick }: {
  picker: typeof EMPTY_PICKER;
  setPicker: (next: typeof EMPTY_PICKER) => void;
  onPick: (folder: FolderFacts, makeFolder: string | null) => void;
}) {
  const { path, typed, making, newName, pasting } = picker;
  const listing = useRead(`folders:${path}`, (s) => {
    if (!s.folders) return Promise.reject(new Error("This app can't make projects here."));
    return s.folders(path || undefined);
  });
  const l = listing.data;
  const atRoot = !!l && l.folder.path === l.root;
  const parentLabel = l?.parent === l?.root && l?.rootShown === "~" ? "Home" : l?.parent?.split("/").pop();
  const invalidPath = listing.state === "error" && typed.trim() === path;
  const nameIssue = making ? newFolderIssue(newName, l?.folders ?? []) : null;
  // Opening a folder replaces the list under the pressed button: move focus to the folder's name so
  // a keyboard or screen reader user stays in place and hears where they are.
  const pathHeading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const goTo = (next: string) => {
    moved.current = next !== path;
    setPicker({ ...picker, path: next, making: false, newName: "" });
  };
  useEffect(() => {
    if (moved.current && l && listing.state !== "reading") {
      moved.current = false;
      pathHeading.current?.focus();
    }
  }, [l, listing.state]);

  const open = (e: FormEvent) => {
    e.preventDefault();
    if (typed.trim()) goTo(typed.trim());
  };

  return (
    <section className="stack-group" aria-label="Pick a folder">
      <div className="panel stack">
        <p className="t-small new-project-progress">Open an existing folder or choose where to put a new one. Changes start when you press Make on step 5.</p>
        <div>
          <button type="button" className="btn btn-quiet btn-flush" aria-expanded={pasting} onClick={() => setPicker({ ...picker, pasting: !pasting })}>Paste a folder path</button>
        </div>
        {pasting && (
          <form className="stack" onSubmit={open} role="search" aria-label="Open a folder by its path">
            <label className="t-label" htmlFor="new-project-path-field">Folder path</label>
            <p id="new-project-path-help" className="t-small new-project-progress">For example, <code>~/Sites/my-site</code>.</p>
            <div className="row path-row">
              <input
                id="new-project-path-field"
                className="field grow"
                value={typed}
                onChange={(e) => setPicker({ ...picker, typed: e.target.value })}
                aria-describedby={invalidPath ? "new-project-path-help new-project-path-error" : "new-project-path-help"}
                aria-invalid={invalidPath || undefined}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
              />
              <button type="submit" className="btn" disabled={!typed.trim()}>Open</button>
            </div>
          </form>
        )}
      </div>

      {listing.state === "error" && (
        <div id="new-project-path-error" role="alert">
          <Failed error={listing.error} />
          <button type="button" className="btn" onClick={() => goTo("")}>Return to the starting folder</button>
        </div>
      )}
      {!l && listing.state !== "error" && <Reading what="folders" />}
      {l && (
        <div className="panel stack">
          <div className="row folder-head">
            <FolderGlyph git={l.folder.git.repo} />
            <div className="grow">
              <h2 className="t-heading new-project-path" ref={pathHeading} tabIndex={-1} aria-live="polite" style={{ margin: 0 }}>
                {atRoot && l.rootShown === "~" ? "Home" : l.folder.shown}
              </h2>
              {atRoot ? (
                <p className="t-small" style={{ margin: 0 }}>
                  {l.rootShown === "~" ? "Home is your Mac user folder (~)." : "This is the starting folder."} Choose a project folder inside it.
                </p>
              ) : (
                <FolderFactsLine folder={l.folder} />
              )}
            </div>
          </div>
          <div className="row folder-actions">
            {!atRoot && (
              <button type="button" className="btn btn-primary" disabled={!!l.folder.project} onClick={() => onPick(l.folder, null)}>
                Use this folder
              </button>
            )}
            {l.parent && (
              <button type="button" className="btn" onClick={() => goTo(l.parent!)} aria-label={`Up to ${parentLabel}`}>
                <span aria-hidden="true">↑ </span>
                {parentLabel}
              </button>
            )}
            <button type="button" className="btn" aria-expanded={making} onClick={() => setPicker({ ...picker, making: !making })}>New folder</button>
          </div>
          {making && (
            <form
              className="stack panel-sunken"
              onSubmit={(e) => {
                e.preventDefault();
                if (newName.trim() && !nameIssue) onPick(l.folder, newName.trim());
              }}
            >
              <label className="grow">
                <span className="t-label">New folder's name</span>
                <input className="field" value={newName} onChange={(e) => setPicker({ ...picker, newName: e.target.value })} placeholder="my-new-site" spellCheck={false} autoCapitalize="off" autoFocus aria-invalid={!!nameIssue || undefined} aria-describedby="new-folder-issue" />
              </label>
              <span id="new-folder-issue" className="t-small" role="status">
                {nameIssue ?? ""}
              </span>
              <div>
                <button type="submit" className="btn btn-primary btn-large" disabled={!newName.trim() || !!nameIssue}>
                  Choose this new folder
                </button>
              </div>
            </form>
          )}
          {l.folders.length > 0 ? (
            <ul className="folder-list" aria-label={`Folders in ${l.folder.name}`}>
              {l.folders.map((f) => (
                <li key={f.path}>
                  <button type="button" className="folder-row" onClick={() => goTo(f.path)} aria-label={folderLabel(f)}>
                    <FolderGlyph git={f.git} />
                    <span className="grow">{f.name}</span>
                    {f.project && <span className="t-label">project</span>}
                    {!f.project && f.git && <span className="t-label">git</span>}
                    <span className="chevron" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="t-small" style={{ margin: 0 }}>No folders inside this one.</p>
          )}
          {l.truncated && <p className="t-small" style={{ margin: 0 }}>Only the first folders are shown. Paste a path above for another.</p>}
        </div>
      )}
    </section>
  );
}

export function newFolderIssue(name: string, siblings: FolderEntry[]): string | null {
  const n = name.trim();
  if (!n) return null;
  const issue = folderNameIssue(n);
  if (issue) return issue;
  if (siblings.some((f) => f.name.toLowerCase() === n.toLowerCase())) return `${n} is already here. Open it instead.`;
  return null;
}

function folderLabel(f: FolderEntry): string {
  return `${f.name}${f.project ? ", already a project" : f.git ? ", git repository" : ""}. Open.`;
}

function FolderGlyph({ git }: { git: boolean }) {
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M1.5 4 V13 H14.5 V5.5 H7.5 L6 4 Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      {git && <circle cx="11.5" cy="10" r="1.8" fill="currentColor" />}
    </svg>
  );
}

function NameStep({ draft, setDraft, back, next }: { draft: Draft; setDraft: (fn: (d: Draft) => Draft) => void; back: () => void; next: () => void }) {
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const [showSlug, setShowSlug] = useState(draft.slugEdited);
  const taken = useMemo(() => (portfolio.data?.projects ?? []).map((p) => ({ slug: p.slug, title: p.title })), [portfolio.data]);
  const problem = nameProblem(draft, taken);
  const [tried, setTried] = useState(false);
  return (
    <form
      className="stack-group"
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (!problem) next();
      }}
    >
      <div className="panel stack">
        <label className="stack">
          <span className="t-label">Name</span>
          <input
            className="field new-project-big"
            value={draft.title}
            data-autofocus
            onChange={(e) => {
              const title = e.target.value;
              setDraft((d) => ({ ...d, title, titleEdited: true, slug: d.slugEdited ? d.slug : slugFrom(title) }));
            }}
            aria-invalid={(tried && !!problem) || undefined}
            aria-describedby="name-help"
          />
        </label>
        <p id="name-help" className="t-small" style={{ margin: 0 }} role={tried && problem ? "alert" : undefined}>
          {tried && problem ? problem : `This is what you'll see everywhere in Arcadia. Its short name is ${draft.slug || "…"}.`}
        </p>
        <div>
          <button type="button" className="btn btn-quiet btn-flush" aria-expanded={showSlug} onClick={() => setShowSlug((v) => !v)}>
            Change the short name
          </button>
        </div>
        {showSlug && (
          <label className="stack">
            <span className="t-label">Short name (small letters, numbers and dashes)</span>
            <input
              className="field new-project-short-name"
              value={draft.slug}
              spellCheck={false}
              autoCapitalize="off"
              onChange={(e) => {
                const slug = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-");
                setDraft((d) => ({ ...d, slug, slugEdited: true }));
              }}
            />
          </label>
        )}
      </div>
      <Nav back={back} />
    </form>
  );
}

function LookStep({ draft, setDraft, back, next }: { draft: Draft; setDraft: (fn: (d: Draft) => Draft) => void; back: () => void; next: () => void }) {
  const offered = MARK_CHOICES.some((m) => m.mark === draft.mark);
  const [own, setOwn] = useState(offered ? "" : draft.mark);
  const brand = previewBrand(draft);
  const ownOk = markIssue(own) === null;
  return (
    <form
      className="stack-group"
      onSubmit={(e) => {
        e.preventDefault();
        if (ownOk) next();
      }}
    >
      <div className="panel stack">
        <fieldset className="stack">
          <legend className="t-heading">Colour</legend>
          <div className="swatches">
            {BRAND_SWATCHES.map((s) => (
              <label key={s.hex} className="swatch" style={{ ["--swatch" as string]: s.hex }}>
                <input type="radio" name="accent" value={s.hex} checked={draft.accent === s.hex} onChange={() => setDraft((d) => ({ ...d, accent: s.hex, lookEdited: true }))} />
                <span className="swatch-dot" aria-hidden="true" />
                <span className="t-small">{s.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="stack">
          <legend className="t-heading">Mark</legend>
          <div className="marks">
            {MARK_CHOICES.map((m) => (
              <label key={m.mark} className="mark-choice" title={m.name}>
                <input
                  type="radio"
                  name="mark"
                  value={m.mark}
                  checked={draft.mark === m.mark}
                  onChange={() => {
                    setOwn("");
                    setDraft((d) => ({ ...d, mark: m.mark, lookEdited: true }));
                  }}
                  aria-label={m.name}
                />
                <span aria-hidden="true">{m.mark}</span>
              </label>
            ))}
            <label className="mark-choice" title="First letter of the name">
              <input
                type="radio"
                name="mark"
                value=""
                checked={draft.mark === ""}
                onChange={() => {
                  setOwn("");
                  setDraft((d) => ({ ...d, mark: "", lookEdited: true }));
                }}
                aria-label="first letter of the name"
              />
              <span aria-hidden="true">{(draft.title.trim() || "A").charAt(0).toUpperCase()}</span>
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
                if (value.trim() && markIssue(value) === null) setDraft((d) => ({ ...d, mark: value.trim(), lookEdited: true }));
              }}
              aria-invalid={!ownOk || undefined}
              aria-describedby="mark-help"
            />
            <span id="mark-help" className="t-small" role="status">
              {ownOk ? "" : "Just one emoji, please."}
            </span>
          </label>
        </fieldset>
      </div>
      <div className="panel stack" aria-label="Preview">
        <span className="t-label">Preview</span>
        <div className="row new-project-preview">
          <Mark brand={brand} size="xl" fallback={brand.name} />
          <span className="t-title grow">{brand.name}</span>
          <span className="btn btn-primary" aria-hidden="true">
            Open
          </span>
        </div>
      </div>
      <Nav back={back} disabled={!ownOk} />
    </form>
  );
}

function GoalStep({ draft, setDraft, back, next }: { draft: Draft; setDraft: (fn: (d: Draft) => Draft) => void; back: () => void; next: () => void }) {
  return (
    <form
      className="stack-group"
      onSubmit={(e) => {
        e.preventDefault();
        next();
      }}
    >
      <div className="panel stack">
        <label className="stack">
          <span className="t-label">In one sentence (you can skip this)</span>
          <textarea className="field new-project-big" rows={3} maxLength={500} value={draft.goal} data-autofocus placeholder="A website that…" onChange={(e) => setDraft((d) => ({ ...d, goal: e.target.value }))} aria-describedby="goal-help" />
        </label>
        <p id="goal-help" className="t-small" style={{ margin: 0 }}>
          {coordinatorName()} reads this first, and the Focus Board shows it under the name.
        </p>
      </div>
      <Nav back={back} nextLabel={draft.goal.trim() ? "Next" : "Skip"} />
    </form>
  );
}

function MakeStep({ draft, setDraft, jump, back, make, busy, error }: {
  draft: Draft;
  setDraft: (fn: (d: Draft) => Draft) => void;
  jump: (step: number) => void;
  back: () => void;
  make: () => Promise<void>;
  busy: boolean;
  error: Error | null;
}) {
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  // Forward can reach this screen after an edit that never passed the name step.
  const badName = nameProblem(draft, portfolio.data?.projects ?? []);
  const f = draft.folder!;
  const repo = !draft.makeFolder && f.git.repo;
  const hasRemote = !draft.makeFolder && !!(f.git.github || f.git.remote);
  const github = githubFrom(draft.github);
  // Only a GitHub repo that will be used can hold up Make.
  const githubUsed = (repo || draft.startGit) && !hasRemote;
  const githubBad = githubUsed && !!draft.github.trim() && !github;
  const brand = previewBrand(draft);
  const where = draft.makeFolder ? `${f.shown}/${draft.makeFolder}` : f.shown;

  return (
    <form className="stack-group" onSubmit={(e) => e.preventDefault()}>
      <dl className="panel summary-list">
        <Row term="Folder" busy={busy} onChange={() => jump(0)}>
          {where}
          {draft.makeFolder ? " (new)" : ""}
        </Row>
        <Row term="Name" busy={busy} onChange={() => jump(1)}>
          {draft.title.trim()} <span className="t-small">({draft.slug})</span>
        </Row>
        <Row term="Look" busy={busy} onChange={() => jump(2)}>
          <span className="row-tight">
            <Mark brand={brand} size="md" fallback={brand.name} />
            {BRAND_SWATCHES.find((s) => s.hex === draft.accent)?.name ?? draft.accent}
          </span>
        </Row>
        <Row term="For" busy={busy} onChange={() => jump(3)}>
          {draft.goal.trim() || <span className="t-small">Not said yet</span>}
        </Row>
      </dl>

      <div className="panel">
        <fieldset className="stack">
          <legend className="t-heading">Git and GitHub</legend>
          {repo ? (
            <p style={{ margin: 0 }}>
              It's a git repository{f.git.github ? `, on GitHub as ${f.git.github}` : f.git.remote ? " with a remote that isn't GitHub" : ""}.
            </p>
          ) : (
            <label className="row check-row">
              <input type="checkbox" checked={draft.startGit} onChange={(e) => setDraft((d) => ({ ...d, startGit: e.target.checked }))} />
              <span>
                Start a git repository <span className="t-small">(recommended)</span>
                <span className="sr-only">: Arcadia's helpers work through git</span>
              </span>
            </label>
          )}
          {!hasRemote && (repo || draft.startGit) && (
            <label className="stack">
              <span className="t-label">GitHub repo, if any</span>
              <input
                className="field"
                value={draft.github}
                spellCheck={false}
                autoCapitalize="off"
                placeholder="owner/name"
                onChange={(e) => setDraft((d) => ({ ...d, github: e.target.value }))}
                aria-invalid={githubBad || undefined}
                aria-describedby="github-help"
              />
              <span id="github-help" className="t-small" role="status">
                {githubBad ? "That doesn't look like a GitHub repo. Try owner/name." : "owner/name or a link. Arcadia doesn't make one for you."}
              </span>
            </label>
          )}
        </fieldset>
      </div>

      {/* Folded by default: the summary above is what the operator checks; the steps are there to read. */}
      <details className="panel will-do-panel">
        <summary className="t-heading">What Arcadia will do ({plan(draft).length})</summary>
        <ol className="will-do">
          {plan(draft).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
        <p className="t-small will-do-note">
          It starts no work. The two files it adds aren't committed; {coordinatorName()} can do that with you.
        </p>
      </details>

      {badName && <p className="panel" role="alert">{badName}</p>}
      {error && <Failed error={error} />}
      <div className="row new-project-nav">
        <button type="button" className="btn btn-large" onClick={back} disabled={busy}>
          Back
        </button>
        <span className="grow" />
        <button type="button" className="btn btn-primary btn-large" disabled={busy || githubBad || !!badName} onClick={() => void make()}>
          {busy ? "Making it…" : `Make ${draft.title.trim()}`}
        </button>
      </div>
    </form>
  );
}

function Row({ term, children, onChange, busy }: { term: string; children: ReactNode; onChange: () => void; busy: boolean }) {
  return (
    <div className="row summary-row">
      <dt className="t-label">{term}</dt>
      <dd className="grow" style={{ margin: 0 }}>
        {children}
      </dd>
      <button type="button" className="btn btn-quiet" onClick={onChange} disabled={busy} aria-label={`Change ${term.toLowerCase()}`}>
        Change
      </button>
    </div>
  );
}

function Made({ report }: { report: NewProjectReport }) {
  return (
    <section className="stack-group" aria-label="What was done">
      <div className="panel">
        <ul className="did-list">
          {report.did.map((line) => (
            <li key={line} className="row-tight">
              <StatusGlyph status={line.startsWith("Couldn't") ? "failed" : "done"} size="sm" label={line.startsWith("Couldn't") ? "Not done" : "Done"} />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="row new-project-nav new-project-done-nav">
        <a className="btn btn-large" href={href({ name: "board", step: null })}>
          See the Focus Board
        </a>
        <span className="grow" />
        <button type="button" className="btn btn-primary btn-large" onClick={() => go({ name: "project", slug: report.slug, tab: "map", sheet: null })} data-autofocus>
          Talk with {coordinatorName()}
        </button>
      </div>
    </section>
  );
}
