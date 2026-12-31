/**
 * The Lab: quick experiments, each a page that opens at once (server/lab.ts).
 * Before the Lab exists, one press sets it up from Arcadia's template; then
 * the operator says what to try, opens each experiment, shares it once the
 * Lab is deployed, and makes one a project of its own when it earns it.
 */
import { useState, type FormEvent } from "react";
import { EXPERIMENT_NAME, experimentName, parseExperimentRef, type LabCopy, type LabExperiment, type LabPull, type LabReport, type LabView, type StarterChoice, type StarterId } from "../contract/lab.ts";
import { useLab, type LabClient } from "../client/lab.ts";
import { href } from "../client/router.ts";
import { Reading } from "../components/Reading.tsx";
import { NewTabLink } from "../components/NewTabLink.tsx";
import { useKeptText } from "../client/keptWords.ts";
import { PictureTray, usePictures } from "../components/PictureTray.tsx";
import { coordinatorName } from "../contract/personaNames.ts";

export function Lab() {
  const { view, state, client, reload } = useLab();
  // The set-up report outlives the set-up form, which goes once the Lab exists.
  const [setUpReport, setSetUpReport] = useState<LabReport | null>(null);
  if (state === "off" || (state === "error" && !view))
    return (
      <div className="lab-page stack">
        <Head view={null} />
        <p className="panel lab-note" role={state === "error" ? "alert" : undefined}>
          {state === "off" ? "The Lab is off on this host." : "Couldn't read the Lab. Try again in a moment."}
        </p>
      </div>
    );
  if (!view) return <Reading what="the Lab" />;
  return (
    <div className="lab-page stack">
      <Head view={view} />
      {state === "error" && (
        <p className="panel row lab-note" role="alert">
          <span className="grow">Couldn't read the Lab again; this may be out of date.</span>
          <button type="button" className="btn" onClick={reload}>
            Try again
          </button>
        </p>
      )}
      {view.notice && (
        <p className="panel lab-note t-small" role="status">
          {view.notice}
        </p>
      )}
      {setUpReport && view.lab && (
        <div className="panel">
          <Report report={setUpReport} error={null} />
        </div>
      )}
      {view.lab && !view.lab.github && <PutOnGithub client={client} owner={view.githubLogin} onDone={reload} />}
      {view.lab ? (
        <>
          <NewExperiment client={client} names={view.experiments.map((e) => e.name)} onDone={reload} />
          {(view.copies ?? []).length > 0 && <Copies copies={view.copies} client={client} />}
          {view.pulls.length > 0 && <Pulls view={view} client={client} />}
          <Experiments view={view} />
        </>
      ) : (
        <SetUp view={view} client={client} onDone={reload} onReport={setSetUpReport} />
      )}
    </div>
  );
}

function Head({ view }: { view: LabView | null }) {
  const lab = view?.lab;
  return (
    <header className="panel stack lab-head">
      <div className="row">
        <h1 className="t-title grow">
          <span aria-hidden="true">🧪 </span>Lab
        </h1>
        {/* An experiment built into the app, since Lab pages run sandboxed and can't read your cards. */}
        <a className="btn btn-quiet" href={href({ name: "voice-menu" })}>
          Voice menu
        </a>
        {lab && view?.site && (
          <a className="btn btn-quiet" href={href({ name: "lab", experiment: "site" })}>
            Your site
          </a>
        )}
        {lab && (
          <a className="btn btn-quiet" href={href({ name: "project", slug: lab.slug, tab: "map", sheet: null })}>
            Room
          </a>
        )}
      </div>
      <p className="t-small lab-note">
        {lab ? (
          <>
            {lab.shown}
            {lab.github ? ` · github.com/${lab.github}` : " · on this computer only"}
            {lab.url ? ` · shared at ${lab.url}` : " · no published site recorded"}
          </>
        ) : (
          "Quick experiments: each one a page you can try right away, on your phone too."
        )}
      </p>
    </header>
  );
}

export function Report({ report, error }: { report: LabReport | null; error: string | null }) {
  if (error)
    return (
      <p className="t-small lab-error" role="alert">
        {error}
      </p>
    );
  if (!report) return null;
  return (
    <ul className="t-small lab-did" role="status">
      {report.did.map((line, i) => (
        <li key={i}>{line}</li>
      ))}
    </ul>
  );
}

export function useAction(run: () => Promise<LabReport>, onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<LabReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const go = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setReport(await run());
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, report, error, go };
}

function SetUp({ view, client, onDone, onReport }: { view: LabView; client: LabClient; onDone: () => void; onReport: (report: LabReport) => void }) {
  const [folder, setFolder] = useState(view.suggestedFolder);
  const [name, setName] = useState("lab");
  const [onGithub, setOnGithub] = useState(!!view.githubLogin);
  const [repo, setRepo] = useState(view.githubLogin ? `${view.githubLogin}/lab` : "");
  const action = useAction(async () => {
    const report = await client.setUp({ folder, name: name.trim(), github: onGithub && repo.trim() ? repo.trim() : null });
    onReport(report);
    return report;
  }, onDone);
  return (
    <form className="panel stack lab-form" onSubmit={(e) => void action.go(e)} aria-labelledby="lab-setup-head">
      <h2 className="t-heading" id="lab-setup-head">
        Set up the Lab
      </h2>
      <p className="t-small lab-note">
        Arcadia makes one folder from its Lab template, with a first experiment in it, and adds it to your projects. Every experiment you start later goes in it.
      </p>
      <label className="stack">
        <span className="t-label">In the folder</span>
        <input className="field" value={folder} onChange={(e) => setFolder(e.target.value)} autoComplete="off" spellCheck={false} />
      </label>
      <label className="stack">
        <span className="t-label">Name</span>
        <input className="field" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" spellCheck={false} />
      </label>
      <label className="row lab-check">
        <input type="checkbox" checked={onGithub} onChange={(e) => setOnGithub(e.target.checked)} />
        <span className="grow">Make it a private GitHub repository</span>
      </label>
      {onGithub && (
        <label className="stack">
          <span className="t-label">Repository (owner/name)</span>
          <input className="field" value={repo} onChange={(e) => setRepo(e.target.value)} autoComplete="off" spellCheck={false} placeholder="you/lab" />
        </label>
      )}
      <div className="row">
        <button type="submit" className="btn btn-primary btn-large" disabled={action.busy || !name.trim() || (onGithub && !repo.includes("/"))}>
          {action.busy ? "Setting it up…" : "Set up the Lab"}
        </button>
      </div>
      <Report report={action.report} error={action.error} />
    </form>
  );
}

/** A Lab kept on this computer (or whose GitHub step failed) goes on GitHub with one press. */
function PutOnGithub({ client, owner, onDone }: { client: LabClient; owner: string | null; onDone: () => void }) {
  const [repo, setRepo] = useState(owner ? `${owner}/lab` : "");
  const action = useAction(() => client.setUp({ folder: null, name: "lab", github: repo.trim() }), onDone);
  return (
    <form className="panel stack lab-form" onSubmit={(e) => void action.go(e)} aria-label="Put the Lab on GitHub">
      <label className="stack">
        <span className="t-label">Put it on GitHub as a private repository (owner/name)</span>
        <input className="field" value={repo} onChange={(e) => setRepo(e.target.value)} autoComplete="off" spellCheck={false} placeholder="you/lab" />
      </label>
      <div className="row">
        <button type="submit" className="btn" disabled={action.busy || !repo.includes("/")}>
          {action.busy ? "Putting it on GitHub…" : "Put it on GitHub"}
        </button>
      </div>
      <Report report={action.report} error={action.error} />
    </form>
  );
}

/** The Lab's own starters, as the form offers them. */
export const LAB_STARTER_CHOICES: StarterChoice[] = [
  { id: "page", title: "A page" },
  { id: "game", title: "A game 🎮" }
];

/** In a project rather than the Lab: whose it is, its starters, and whether anyone can read its repository. */
export interface ExperimentHome {
  slug: string;
  title: string;
  starters: StarterChoice[];
  /** Its repository is public: said before the form's fields, and sent along as seen. */
  publicRepo: boolean;
}

export function NewExperiment({ client, names, onDone, home }: { client: LabClient; names: string[]; onDone: () => void; home?: ExperimentHome }) {
  // A project's draft is its own, so an idea for the arcade never turns up in the Lab.
  const { text: idea, setText: setIdea } = useKeptText(home ? `lab:new:@${home.slug}` : "lab:new");
  const [title, setTitle] = useState("");
  const [starter, setStarter] = useState<StarterId>("page");
  const starters = home?.starters ?? LAB_STARTER_CHOICES;
  const name = experimentName(title);
  const taken = !!title.trim() && names.some((n) => (parseExperimentRef(n)?.name ?? n) === name);
  const pictures = usePictures();
  const action = useAction(async () => {
    const sent = pictures.ready;
    const report = await client.newExperiment({ name, title: title.trim(), idea: idea.trim(), starter, ...(sent.length ? { pictures: sent } : {}), ...(home ? { project: home.slug } : {}), ...(home?.publicRepo ? { publicSeen: true as const } : {}) });
    setIdea("");
    setTitle("");
    pictures.clear(sent);
    return report;
  }, onDone);
  return (
    <form
      className="panel stack lab-form"
      onSubmit={(e) => void action.go(e)}
      aria-labelledby="lab-new-head"
      data-dragging={pictures.dragging ? "" : undefined}
      onDragOver={pictures.onDragOver}
      onDragLeave={pictures.onDragLeave}
      onDrop={pictures.onDrop}
    >
      <h2 className="t-heading" id="lab-new-head">
        Try something new
      </h2>
      {home?.publicRepo && (
        <p className="panel-sunken t-small lab-note lab-public" role="note">
          <strong>{home.title}'s repository is public.</strong> Anyone can read an experiment you start here, and what you write about it, once it is pushed.
        </p>
      )}
      <div className="stack" role="group" aria-labelledby="lab-starter-label">
        <span className="t-label" id="lab-starter-label">
          Start from
        </span>
        <span className="seg lab-starters">
          {starters.map((s) => (
            <button key={s.id} type="button" aria-pressed={starter === s.id} onClick={() => setStarter(s.id)} disabled={action.busy}>
              {s.title}
            </button>
          ))}
        </span>
      </div>
      <label className="stack">
        <span className="t-label">What do you want to try?</span>
        <textarea className="field" rows={3} value={idea} onChange={(e) => setIdea(e.target.value)} onPaste={pictures.onPaste} placeholder={starter === "game" ? "A game where…" : "A page that…"} readOnly={action.busy} />
      </label>
      <PictureTray pictures={pictures} disabled={action.busy} />
      <label className="stack">
        <span className="t-label">Call it</span>
        <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} autoComplete="off" placeholder="Tide clock" maxLength={80} readOnly={action.busy} />
      </label>
      {title.trim() && (
        <p className="t-small lab-note" role={taken ? "alert" : undefined}>
          {taken
            ? `There's already an experiment called ${name}.`
            : `It goes in experiments/${name}/${home ? ` on its own branch, experiment/${name}, with a pull request; ${home.title}'s main is untouched` : ""}. ${
                starter !== "page" && starter !== "game"
                  ? `It starts from ${home?.title ?? "the project"}'s ${starters.find((s) => s.id === starter)?.title ?? starter} starter${idea.trim() ? `, and ${coordinatorName()}'s crew changes it to match your words` : ""}.`
                  : starter === "game"
                  ? `A little game you can play opens at once${idea.trim() ? `, and ${coordinatorName()}'s crew changes it to match your words` : ""}. Its game-settings.js is the file to tweak together.`
                  : idea.trim() || pictures.ready.length
                    ? `${coordinatorName()}'s crew builds it from your ${idea.trim() ? "words" : "pictures"}; a starter page opens at once.`
                    : "With no idea yet, it starts as a blank page."
              }`}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={action.busy || pictures.adding || !title.trim() || taken || !EXPERIMENT_NAME.test(name)}>
          {action.busy ? "Starting…" : "Start it"}
        </button>
        {action.report?.href && (
          <NewTabLink className="btn" href={action.report.href}>
            Open it
          </NewTabLink>
        )}
      </div>
      <Report report={action.report} error={action.error} />
    </form>
  );
}

function Experiments({ view }: { view: LabView }) {
  if (view.experiments.length === 0) return <p className="panel lab-note">No experiments yet.</p>;
  return (
    <section className="panel stack lab-list" aria-labelledby="lab-list-head">
      <h2 className="t-heading" id="lab-list-head">
        Experiments
      </h2>
      <ul className="stack lab-rows">
        {view.experiments.map((x) => (
          <ExperimentRow key={x.name} experiment={x} />
        ))}
      </ul>
    </section>
  );
}

/** One experiment in the Lab's list: its title opens its own page (views/ExperimentPage.tsx); Open it stays one tap away. */
export function ExperimentRow({ experiment: x }: { experiment: LabExperiment }) {
  return (
    <li className="panel-sunken stack lab-row">
      <div className="row lab-links">
        <a className="grow lab-title" href={href({ name: "lab", experiment: x.name })}>
          {x.title}
          <span aria-hidden="true"> ›</span>
        </a>
        <NewTabLink className="btn btn-quiet" href={x.href} label={`Open it: ${x.title}`}>
          Open it
        </NewTabLink>
        {x.share && (
          <NewTabLink className="btn btn-quiet" href={x.share} label={`Share link for ${x.title}`}>
            Share link
          </NewTabLink>
        )}
      </div>
      {x.about && <p className="t-small lab-note">{x.about}</p>}
      {x.graduated && <NowAProject graduated={x.graduated} />}
    </li>
  );
}

function NowAProject({ graduated }: { graduated: NonNullable<LabExperiment["graduated"]> }) {
  return (
    <p className="t-small lab-note">
      Now a project: <a href={href({ name: "project", slug: graduated.slug, tab: "map", sheet: null })}>{graduated.title}</a>
    </p>
  );
}

/** Make it a project: the experiment's folder, with its history, becomes a Project beside the Lab. Once made, the link to it. */
export function Graduate({ experiment: x, owner, client, onDone, beside = "the Lab" }: { experiment: LabExperiment; owner: string | null; client: LabClient; onDone: () => void; beside?: string }) {
  // A project's experiment is "@<project>/<name>": its folder takes the plain name.
  const plain = parseExperimentRef(x.name)?.name ?? x.name;
  const [open, setOpen] = useState(false);
  const [folder, setFolder] = useState(plain);
  const [onGithub, setOnGithub] = useState(!!owner);
  const [repo, setRepo] = useState(owner ? `${owner}/${plain}` : "");
  const action = useAction(() => client.graduate({ name: x.name, folder: folder.trim(), github: onGithub && repo.trim() ? repo.trim() : null }), onDone);
  return (
    <div className="stack">
      {x.graduated ? (
        <>
          <NowAProject graduated={x.graduated} />
          <Report report={action.report} error={null} />
        </>
      ) : !open ? (
        <div className="row">
          <button type="button" className="btn btn-quiet" aria-expanded={false} onClick={() => setOpen(true)}>
            Make it a project…
          </button>
        </div>
      ) : (
        <form className="stack" onSubmit={(e) => void action.go(e)} aria-label={`Make ${x.title} a project`}>
          <p className="t-small lab-note">
            Its folder, with its history, becomes a new project beside {beside}. The experiment stays in {beside} as it is.
          </p>
          <label className="stack">
            <span className="t-label">New folder's name</span>
            <input className="field" value={folder} onChange={(e) => setFolder(e.target.value)} autoComplete="off" spellCheck={false} />
          </label>
          <label className="row lab-check">
            <input type="checkbox" checked={onGithub} onChange={(e) => setOnGithub(e.target.checked)} />
            <span className="grow">Make it a private GitHub repository</span>
          </label>
          {onGithub && (
            <label className="stack">
              <span className="t-label">Repository (owner/name)</span>
              <input className="field" value={repo} onChange={(e) => setRepo(e.target.value)} autoComplete="off" spellCheck={false} />
            </label>
          )}
          <div className="row">
            <button type="submit" className="btn btn-primary" disabled={action.busy || !folder.trim() || (onGithub && !repo.includes("/"))}>
              {action.busy ? "Making it…" : "Make it a project"}
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setOpen(false)} disabled={action.busy}>
              Not now
            </button>
          </div>
          <Report report={action.report} error={action.error} />
        </form>
      )}
    </div>
  );
}

/** The Lab's open pull requests: each one can be tried before it is merged. */
function Pulls({ view, client }: { view: LabView; client: LabClient }) {
  return (
    <section className="panel stack lab-list" aria-labelledby="lab-pulls-head">
      <h2 className="t-heading" id="lab-pulls-head">
        Waiting to merge
      </h2>
      <ul className="stack lab-rows">
        {view.pulls.map((p) => (
          <PullRow key={p.number} pull={p} client={client} />
        ))}
      </ul>
    </section>
  );
}

export function PullRow({ pull, client }: { pull: LabPull; client: LabClient }) {
  // Nothing in the Lab's view changes with a preview, so there is nothing to read again.
  const action = useAction(() => client.preview({ pr: pull.number }), () => undefined);
  return (
    <li className="panel-sunken stack lab-row">
      <div className="row">
        <NewTabLink className="grow lab-title" href={pull.url}>
          #{pull.number} {pull.title}
        </NewTabLink>
        <button type="button" className="btn btn-quiet" onClick={() => void action.go()} disabled={action.busy}>
          {action.busy ? "Getting it…" : action.report ? "Preview again" : "Preview"}
        </button>
      </div>
      {/* Old links would open a stale checkout while a new preview runs or after one fails. */}
      {!action.busy && !action.error && action.report?.links && <PreviewLinks links={action.report.links} />}
      <Report report={action.report} error={action.error} />
    </li>
  );
}

/** Workers' own copies of the Lab on this host: each can be tried before any pull request exists. */
export function Copies({ copies, client }: { copies: LabCopy[]; client: LabClient }) {
  return (
    <section className="panel stack lab-list" aria-labelledby="lab-copies-head">
      <h2 className="t-heading" id="lab-copies-head">
        Being built
      </h2>
      <ul className="stack lab-rows">
        {copies.map((c) => (
          <CopyRow key={c.id} copy={c} client={client} />
        ))}
      </ul>
    </section>
  );
}

function CopyRow({ copy, client }: { copy: LabCopy; client: LabClient }) {
  const action = useAction(() => client.preview({ copy: copy.id }), () => undefined);
  const label = copy.subject || copy.branch || "A worker's copy";
  return (
    <li className="panel-sunken stack lab-row">
      <div className="row">
        <span className="grow lab-title">
          {label}
          {copy.branch && copy.subject && <span className="t-small"> ·{copy.branch}</span>}
        </span>
        <button type="button" className="btn btn-quiet" onClick={() => void action.go()} disabled={action.busy} aria-label={`${action.report ? "Preview again" : "Preview"}: ${label}`}>
          {action.busy ? "Getting it…" : action.report ? "Preview again" : "Preview"}
        </button>
      </div>
      {!action.busy && !action.error && action.report?.links && <PreviewLinks links={action.report.links} />}
      <Report report={action.report} error={action.error} />
    </li>
  );
}

/** A preview's pages: each opens in a new tab, leaving the Lab where it was. */
export function PreviewLinks({ links }: { links: NonNullable<LabReport["links"]> }) {
  if (links.length === 0) return null;
  return (
    <div className="row lab-links">
      {links.map((l) => (
        <NewTabLink key={l.href} className="btn btn-primary" href={l.href}>
          Open {l.title}
        </NewTabLink>
      ))}
    </div>
  );
}
