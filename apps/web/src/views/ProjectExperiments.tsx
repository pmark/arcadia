/**
 * Experiments in a project (docs/proposals/lab-in-any-project.md, step 2; design:
 * docs/design/project-experiments/README.md). Off for every project until turned on in its
 * Settings (ExperimentsSetting), which the host refuses, with the reason, while the project's
 * published folder could include them. Once on, Views → Experiments has the Lab's own pieces
 * under the project: Try something new (with the project's starters, and a plain word first
 * when its repository is public), its experiments, and each experiment's page with Open it, the
 * message box to Rowan, the idea board, what the crew is doing, Keep it and Make it a project.
 * Turning off hides all of it and deletes nothing.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { experimentRef, type LabExperiment, type ProjectExperimentsState } from "../contract/lab.ts";
import { announceSwitch, useProjectExperiments, type LabClient } from "../client/lab.ts";
import { href } from "../client/router.ts";
import { taskStatus } from "../design/status.ts";
import { NewTabLink } from "../components/NewTabLink.tsx";
import { Reading } from "../components/Reading.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { Graduate, NewExperiment, Report, useAction } from "./Lab.tsx";
import { Replies, TellRowan } from "./ExperimentPage.tsx";
import { IdeaBoard } from "./IdeaBoard.tsx";
import { Chevron } from "../components/Chevron.tsx";
import { SourceMark } from "./Settings.tsx";
import { coordinatorName } from "../contract/personaNames.ts";

const settingsHref = (slug: string) => href({ name: "project", slug, tab: "settings", sheet: null });
const siteHref = (slug: string) => href({ name: "project", slug, tab: "site", sheet: null });
const listHref = (slug: string) => href({ name: "project", slug, tab: "experiments", sheet: null });

/** The public reminder on a public project's change box. */
const publicReminder = (s: ProjectExperimentsState) => (s.visibility === "public" ? `${s.title}'s repository is public: anyone can read what you send here once it is pushed.` : undefined);

/** Settings → Experiments: folded to one line, Off until turned on. */
export function ExperimentsSetting({ slug }: { slug: string }) {
  const { state, status, problem, client } = useProjectExperiments(slug, false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ words: string; alert: boolean } | null>(null);
  const on = state?.on ?? false;
  const flip = async () => {
    if (busy || !state) return;
    setBusy(true);
    setSaid(null);
    try {
      const next = await client.switchExperiments({ project: slug, on: !on });
      setSaid({ words: next.on ? "Experiments are on. Views → Experiments has them." : "Experiments are off and hidden. Nothing was deleted: turning them on again brings the same ones back.", alert: false });
      announceSwitch(slug);
    } catch (error) {
      setSaid({ words: error instanceof Error ? error.message : String(error), alert: true });
      announceSwitch(slug);
    } finally {
      setBusy(false);
    }
  };
  return (
    <li id="settings-row-experiments" className="settings-row panel" data-open={open || undefined}>
      <button type="button" className="settings-line row" aria-expanded={open} aria-controls="settings-row-experiments-body" onClick={() => setOpen(!open)}>
        <SourceMark source={on ? "set" : "follows"} />
        <span className="settings-name">Experiments</span>
        <span className="sr-only">, </span>
        <span className="settings-value grow">{status === "reading" ? "…" : on ? "On: Views → Experiments" : "Off"}</span>
        <Chevron open={open} />
      </button>
      {said && !open && (
        <p className="t-small settings-saved" role={said.alert ? "alert" : "status"}>
          {said.words}
        </p>
      )}
      {open && (
        <div id="settings-row-experiments-body" className="settings-body stack">
          <p className="t-small lab-note">Try ideas in this project, each a page you open on your phone at once. Each one starts on its own branch with a pull request, so nothing reaches this project's main or its customers by itself.</p>
          {status === "error" && (
            <p className="t-small settings-problem" role="alert">
              {problem ?? "Couldn't read whether Experiments can be on here."}
            </p>
          )}
          {state && !on && state.refused && (
            <p className="t-small settings-problem" role="alert">
              Can't turn on: {state.refused} <a href={siteHref(slug)}>Open Site settings</a>
            </p>
          )}
          {state && (
            <div className="row">
              <button type="button" className={on ? "btn" : "btn btn-primary"} disabled={busy || (!on && !!state.refused)} onClick={() => void flip()}>
                {busy ? (on ? "Turning off…" : "Turning on…") : on ? "Turn off Experiments" : "Turn on Experiments"}
              </button>
              {on && <a className="btn btn-quiet" href={listHref(slug)}>Open Experiments</a>}
            </div>
          )}
          {on && <p className="t-small lab-note">Turning off hides them and stops new ones. It deletes nothing: the experiments, their branches, saves and ideas stay.</p>}
          {said && (
            <p className={`t-small ${said.alert ? "settings-problem" : "settings-saved"}`} role={said.alert ? "alert" : "status"}>
              {said.words}
            </p>
          )}
        </div>
      )}
    </li>
  );
}

/** Views → Experiments: the project's list and Try something new, or one experiment's page. */
export function ProjectExperiments({ slug, title, experiment }: { slug: string; title: string; experiment: string | null }) {
  const { state, experiments, status, problem, client, reload } = useProjectExperiments(slug);
  if (status === "reading" && !state) return <Reading what="the experiments" />;
  if (!state)
    return (
      <Note slug={slug} title={title}>
        {problem ?? "Couldn't read this project's experiments."}
      </Note>
    );
  if (!state.on)
    return (
      <Note slug={slug} title={title}>
        Experiments are off for {title}. Nothing was deleted; <a href={settingsHref(slug)}>turn them on in Settings</a> to see them again.
      </Note>
    );
  const list = experiments ?? [];
  if (experiment) {
    const x = list.find((e) => e.name === experimentRef(slug, experiment));
    if (!x)
      return (
        <Note slug={slug} title={title}>
          No experiment called {experiment} in {title}. <a href={listHref(slug)}>All of {title}'s experiments</a>
        </Note>
      );
    return <ExperimentView slug={slug} state={state} experiment={x} client={client} reload={reload} />;
  }
  return (
    <div className="lab-page stack project-experiments">
      <Heading>{`${title}'s experiments`}</Heading>
      {state.refused && (
        <p className="panel t-small lab-error" role="alert">
          Nothing new starts while this holds: {state.refused} <a href={siteHref(slug)}>Open Site settings</a>
        </p>
      )}
      <div className="project-experiments-grid">
        <NewExperiment client={client} names={list.map((e) => e.name)} onDone={reload} home={{ slug, title, starters: state.starters, publicRepo: state.visibility === "public" }} />
        {list.length === 0 ? (
          <p className="panel lab-note">No experiments here yet.</p>
        ) : (
          <section className="panel stack lab-list" aria-labelledby="px-list-head">
            <h2 className="t-heading" id="px-list-head">
              Experiments
            </h2>
            <ul className="stack lab-rows">
              {list.map((x) => (
                <li key={x.name} className="panel-sunken stack lab-row">
                  <div className="row lab-links">
                    <a className="grow lab-title" href={href({ name: "project", slug, tab: "experiments", sheet: null, experiment: plain(x) })}>
                      {x.title}
                      <span aria-hidden="true"> ›</span>
                    </a>
                    <NewTabLink className="btn btn-quiet" href={x.href} label={`Open it: ${x.title}`}>
                      Open it
                    </NewTabLink>
                  </div>
                  {x.about && <p className="t-small lab-note">{x.about}</p>}
                  {x.kept && <p className="t-small lab-note">Kept: {x.kept.title}</p>}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

const plain = (x: LabExperiment) => x.name.replace(/^@[^/]+\//, "");

function ExperimentView({ slug, state, experiment: x, client, reload }: { slug: string; state: ProjectExperimentsState; experiment: LabExperiment; client: LabClient; reload: () => void }) {
  const tasks = x.tasks ?? [];
  return (
    <div className="lab-page stack project-experiments">
      <header className="panel stack lab-head">
        <p className="t-small lab-note">
          <a href={listHref(slug)}>{state.title}'s experiments</a>
        </p>
        <Heading>{x.title}</Heading>
        {x.about && <p className="lab-note">{x.about}</p>}
        <div className="row lab-links">
          <NewTabLink className="btn btn-primary btn-large" href={x.href} label={`Open it: ${x.title}`}>
            Open it
          </NewTabLink>
        </div>
      </header>
      <div className="project-experiments-grid">
        <div className="stack">
          <TellRowan experiment={x} client={client} onDone={reload} reminder={publicReminder(state)} />
          <IdeaBoard name={x.name} title={x.title} />
        </div>
        <div className="stack">
          <KeepOrLeave slug={slug} state={state} experiment={x} client={client} reload={reload} />
          {tasks.length > 0 && (
            <section className="panel stack lab-list" aria-labelledby="px-tasks-head">
              <h2 className="t-heading" id="px-tasks-head">
                Being worked on
              </h2>
              <ul className="stack lab-rows">
                {tasks.map((t) => (
                  <li key={t.id} className="panel-sunken stack lab-row">
                    <div className="row">
                      <StatusGlyph status={taskStatus(t.status)} size="sm" />
                      <a className="grow lab-title" href={href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: t.id } })}>
                        {t.title}
                      </a>
                    </div>
                    <Replies slug={slug} task={t} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/** Keep it: ordinary work in the project, naming the experiment; or Make it a project of its own. */
function KeepOrLeave({ slug, state, experiment: x, client, reload }: { slug: string; state: ProjectExperimentsState; experiment: LabExperiment; client: LabClient; reload: () => void }) {
  const keep = useAction(() => client.keep({ name: x.name }), reload);
  return (
    <section className="panel stack lab-list" aria-labelledby="px-keep-head">
      <h2 className="t-heading" id="px-keep-head">
        Keep it?
      </h2>
      {x.kept ? (
        <p className="lab-note">
          Kept. <a href={href({ name: "project", slug, tab: "map", sheet: { kind: "task", id: x.kept.task } })}>{x.kept.title}</a> works it into {state.title}.
        </p>
      ) : (
        <>
          <p className="t-small lab-note">
            Keep it and {coordinatorName()}'s crew gets one ordinary task in {state.title} to make it part of the product, naming this experiment and the version you tried. Leave it, and it bothers nobody.
          </p>
          <div className="row">
            <button type="button" className="btn btn-primary" disabled={keep.busy} onClick={() => void keep.go()}>
              {keep.busy ? "Keeping it…" : "Keep it"}
            </button>
          </div>
        </>
      )}
      <Report report={keep.report} error={keep.error} />
      <Graduate experiment={x} owner={null} client={client} onDone={reload} beside={state.title} />
    </section>
  );
}

/** The page's heading, focused on arrival so a screen reader starts there. */
function Heading({ children }: { children: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [children]);
  return (
    <h2 className="t-title" ref={heading} tabIndex={-1}>
      {children}
    </h2>
  );
}

function Note({ slug, title, children }: { slug: string; title: string; children: ReactNode }) {
  return (
    <div className="lab-page stack project-experiments">
      <Heading>{`${title}'s experiments`}</Heading>
      <p className="panel lab-note" role="status">
        {children}
      </p>
      <p className="t-small">
        <a href={href({ name: "project", slug, tab: "map", sheet: null })}>Back to {title}</a>
      </p>
    </div>
  );
}
