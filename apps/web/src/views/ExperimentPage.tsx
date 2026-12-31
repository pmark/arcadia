/**
 * An experiment's own page, #/lab/<name> (docs/design/experiment-page/README.md):
 * its head with Open it and Share link, a message box that tells Rowan what to
 * change (a task about it), what Rowan's crew is working on for it with each
 * task's newest replies, the pull requests that change it with Preview, and
 * Make it a project.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { LAB_ASK_MAX, type LabExperiment, type LabPull, type LabTask, type LabView } from "../contract/lab.ts";
import type { ConversationMessage } from "../contract/operator.ts";
import { useLab, type LabClient } from "../client/lab.ts";
import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { taskStatus } from "../design/status.ts";
import { NewTabLink } from "../components/NewTabLink.tsx";
import { Reading } from "../components/Reading.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { Graduate, PullRow, Report, useAction } from "./Lab.tsx";
import { useKeptText } from "../client/keptWords.ts";
import { PictureTray, usePictures } from "../components/PictureTray.tsx";
import { IdeaBoard } from "./IdeaBoard.tsx";
import { coordinatorName } from "../contract/personaNames.ts";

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
      <TellRowan experiment={x} client={client} onDone={reload} />
      <IdeaBoard name={x.name} title={x.title} />
      {tasks.length > 0 && (
        <section className="panel stack lab-list" aria-labelledby="x-tasks-head">
          <h2 className="t-heading" id="x-tasks-head">
            Being worked on
          </h2>
          <ul className="stack lab-rows">
            {tasks.map((t) => (
              <li key={t.id} className="panel-sunken stack lab-row">
                <div className="row">
                  <StatusGlyph status={taskStatus(t.status)} size="sm" />
                  <a className="grow lab-title" href={href({ name: "project", slug: view.lab!.slug, tab: "map", sheet: { kind: "task", id: t.id } })}>
                    {t.title}
                  </a>
                </div>
                <Replies slug={view.lab!.slug} task={t} />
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
  if (count("running")) parts.push(`${coordinatorName()}'s crew is changing it`);
  if (count("ready")) parts.push(`${count("ready")} waiting to start`);
  if (pulls.length) parts.push(`${pulls.length} waiting to merge`);
  if (parts.length === 0) parts.push(x.graduated ? `Now a project: ${x.graduated.title}` : "Nothing under way");
  const line = parts.join(" · ");
  return x.share ? `${line}.` : `${line}. No public share link yet.`;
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

/** The message box: the operator's words go to Rowan as a task about this experiment, which then shows under Being worked on. */
export function TellRowan({ experiment: x, client, onDone, reminder }: { experiment: LabExperiment; client: LabClient; onDone: () => void; reminder?: string }) {
  const { text: words, setText: setWords } = useKeptText(`lab:${x.name}`);
  const pictures = usePictures();
  const action = useAction(async () => {
    const sent = pictures.ready;
    const report = await client.ask({ name: x.name, words, ...(sent.length ? { pictures: sent } : {}) });
    setWords("");
    pictures.clear(sent);
    return report;
  }, onDone);
  return (
    <form
      className="panel stack lab-form"
      onSubmit={(e) => void action.go(e)}
      aria-labelledby="x-ask-head"
      data-dragging={pictures.dragging ? "" : undefined}
      onDragOver={pictures.onDragOver}
      onDragLeave={pictures.onDragLeave}
      onDrop={pictures.onDrop}
    >
      <h2 className="t-heading" id="x-ask-head">
        Tell {coordinatorName()} what to change
      </h2>
      {reminder && (
        <p className="t-small lab-note lab-public" role="note">
          {reminder}
        </p>
      )}
      <label className="stack">
        <span className="t-label">Your words about {x.title}</span>
        <textarea className="field" rows={3} value={words} onChange={(e) => setWords(e.target.value)} onPaste={pictures.onPaste} placeholder="Make it…" maxLength={LAB_ASK_MAX} readOnly={action.busy} />
      </label>
      <PictureTray pictures={pictures} disabled={action.busy} />
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={action.busy || pictures.adding || !(words.trim() || pictures.ready.length)}>
          {action.busy ? "Sending…" : `Send to ${coordinatorName()}`}
        </button>
      </div>
      <Report report={action.report} error={action.error} />
    </form>
  );
}

/** How many of a task's newest replies the page shows; the rest are in its thread in the Lab's room. */
export const REPLIES_SHOWN = 3;

/** A task's newest replies: its thread in the Lab's room, as plain lines. Nothing while there are none or they can't be read. */
export function Replies({ slug, task }: { slug: string; task: LabTask }) {
  const read = useRead(`lab-replies:${slug}:${task.id}`, (s) => s.conversation(slug, { about: `task:${task.id}`, limit: 20 }));
  const lines = replyLines(read.data ?? []);
  if (lines.length === 0) return null;
  return (
    <ul className="stack t-small lab-replies" aria-label={`Replies on ${task.title}`}>
      {lines.map((r) => (
        <li key={r.id}>
          <span className="t-label">{r.who}: </span>
          {r.text}
          {r.links.map((url) => (
            <span key={url}>
              {" "}
              <NewTabLink href={url}>{url.replace(/^https:\/\/github\.com\//, "")}</NewTabLink>
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

/** The newest replies in a task's thread, each with who said it, its words and its links. */
export function replyLines(messages: ConversationMessage[]): { id: string; who: string; text: string; links: string[] }[] {
  return messages
    .map((m) => ({
      id: m.id,
      who: m.from.kind === "operator" ? "You" : m.from.kind === "system" ? "Arcadia" : m.from.persona.charAt(0).toUpperCase() + m.from.persona.slice(1),
      text: m.parts
        .flatMap((p) => (p.kind === "text" ? [p.text.trim()] : []))
        .filter(Boolean)
        .join(" "),
      links: [...new Set(m.parts.flatMap((p) => (p.kind === "link" ? [p.url] : p.kind === "outputs" ? p.items.flatMap((o) => (o.url ? [o.url] : [])) : [])))]
    }))
    .filter((r) => r.text || r.links.length)
    .slice(-REPLIES_SHOWN);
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
