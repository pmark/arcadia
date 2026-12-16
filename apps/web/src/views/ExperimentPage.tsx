/**
 * An experiment's own page, #/lab/<name> (docs/design/experiment-page/README.md):
 * its head with Open it and Share link, what Rowan's crew is working on for it,
 * the pull requests that change it with Preview, and Make it a project.
 */
import { useEffect, useRef, type ReactNode } from "react";
import type { LabExperiment, LabPull, LabTask, LabView } from "../contract/lab.ts";
import { useLab } from "../client/lab.ts";
import { href } from "../client/router.ts";
import { taskStatus } from "../design/status.ts";
import { NewTabLink } from "../components/NewTabLink.tsx";
import { Reading } from "../components/Reading.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { Graduate, PullRow } from "./Lab.tsx";

export function ExperimentPage({ name }: { name: string }) {
  const { view, state, client, reload } = useLab();
  if (state === "off" || (state === "error" && !view))
    return (
      <Missing>
        {state === "off" ? "The Lab is off on this host." : "Couldn't read the Lab. Try again in a moment."}
      </Missing>
    );
  if (!view) return <Reading what="the experiment" />;
  const x = view.experiments.find((e) => e.name === name);
  if (!view.lab || !x) return <Missing>No experiment called {name} in the Lab.</Missing>;
  const pulls = pullsFor(view, x.name);
  const tasks = x.tasks ?? [];
  return (
    <div className="lab-page stack">
      <Head experiment={x} line={statusLine(x, tasks, pulls)} />
      {state === "error" && (
        <p className="panel row lab-note" role="alert">
          <span className="grow">Couldn't read the Lab again; this may be out of date.</span>
          <button type="button" className="btn" onClick={reload}>
            Try again
          </button>
        </p>
      )}
      {tasks.length > 0 && (
        <section className="panel stack lab-list" aria-labelledby="x-tasks-head">
          <h2 className="t-heading" id="x-tasks-head">
            Being worked on
          </h2>
          <ul className="stack lab-rows">
            {tasks.map((t) => (
              <li key={t.id} className="panel-sunken row lab-row">
                <StatusGlyph status={taskStatus(t.status)} size="sm" />
                <a className="grow lab-title" href={href({ name: "project", slug: view.lab!.slug, tab: "map", sheet: { kind: "task", id: t.id } })}>
                  {t.title}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {pulls.length > 0 && (
        <section className="panel stack lab-list" aria-labelledby="x-pulls-head">
          <h2 className="t-heading" id="x-pulls-head">
            Waiting to merge
          </h2>
          <ul className="stack lab-rows">
            {pulls.map((p) => (
              <PullRow key={p.number} pull={p} client={client} />
            ))}
          </ul>
        </section>
      )}
      <section className="panel stack lab-list" aria-label={x.graduated ? "Its project" : "Make it a project"}>
        <Graduate experiment={x} owner={view.lab.github?.split("/")[0] ?? null} client={client} onDone={reload} />
      </section>
    </div>
  );
}

/** The pull requests that change this experiment's folder. An older host that doesn't say which experiments a pull request changes shows none. */
export function pullsFor(view: LabView, name: string): LabPull[] {
  return view.pulls.filter((p) => p.experiments?.includes(name));
}

/** One sentence on where it stands, for the head's status line. */
export function statusLine(x: LabExperiment, tasks: LabTask[], pulls: LabPull[]): string {
  const count = (status: LabTask["status"]) => tasks.filter((t) => t.status === status).length;
  const parts: string[] = [];
  if (count("needs-you")) parts.push(`${count("needs-you")} ${count("needs-you") === 1 ? "task needs" : "tasks need"} you`);
  if (count("failed")) parts.push(`${count("failed")} stuck`);
  if (count("running")) parts.push("Rowan's crew is changing it");
  if (count("ready")) parts.push(`${count("ready")} waiting to start`);
  if (pulls.length) parts.push(`${pulls.length} waiting to merge`);
  if (parts.length === 0) parts.push(x.graduated ? `Now a project: ${x.graduated.title}` : "Nothing under way");
  const line = parts.join(" · ");
  return x.share ? `${line}.` : `${line}. Not shared yet: the Lab isn't deployed.`;
}

function Head({ experiment: x, line }: { experiment: LabExperiment; line: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // Arriving, VoiceOver starts at the experiment's name.
  useEffect(() => heading.current?.focus(), [x.name]);
  return (
    <header className="panel stack lab-head">
      <p className="t-small lab-note">
        <a href={href({ name: "lab" })}>
          <span aria-hidden="true">🧪 </span>Lab
        </a>
      </p>
      <h1 className="t-title" ref={heading} tabIndex={-1}>
        {x.title}
      </h1>
      {x.about && <p className="lab-note">{x.about}</p>}
      <p className="t-small lab-note" role="status">
        {line}
      </p>
      <div className="row lab-links">
        <NewTabLink className="btn btn-primary btn-large" href={x.href} label={`Open it: ${x.title}`}>
          Open it
        </NewTabLink>
        {x.share && (
          <NewTabLink className="btn btn-large" href={x.share} label={`Share link for ${x.title}`}>
            Share link
          </NewTabLink>
        )}
      </div>
    </header>
  );
}

function Missing({ children }: { children: ReactNode }) {
  return (
    <div className="lab-page stack">
      <header className="panel stack lab-head">
        <h1 className="t-title">
          <span aria-hidden="true">🧪 </span>Lab
        </h1>
      </header>
      <p className="panel lab-note">
        {children} <a href={href({ name: "lab" })}>Go to the Lab</a>
      </p>
    </div>
  );
}
