/**
 * Today's brief, at #/brief (docs/design/calm/README.md §3.6, §4.6, §4.7).
 * The first view only says which projects need the operator soon, which are
 * moving and what was set aside a while ago, by logo and name
 * (design/briefGlance.ts). A row opens into a few sentences. What happened
 * since the last look is one fold: "Hear it" reads its words aloud in
 * Arcadia's own voice, played on this device (client/hostReading.ts); when
 * that voice can't be reached the screen says so and the device reads it.
 * With voice on it is read once on opening, and the fold starts open: the
 * words heard are the words shown (src/design/brief.ts).
 */
import { useEffect, useId, useRef, type ReactNode } from "react";
import { OperatorError, type Brief } from "../contract/operator.ts";
import { useRead, useSourceWithRefresh } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { Failed, Stale } from "../components/Reading.tsx";
import { ProjectName } from "../components/ProjectGroups.tsx";
import { Scope } from "../components/Scope.tsx";
import { TapFold } from "../components/TapRow.tsx";
import { askHref, priorityHref, useWorkPriority } from "../components/WorkPriority.tsx";
import { greeting } from "../design/brief.ts";
import { briefGlance, glanceWords } from "../design/briefGlance.ts";
import { plainTitle } from "./one.ts";
import { useVoice } from "../voice/VoiceProvider.tsx";
import { stopSpeaking } from "../voice/speech.ts";
import { useHostReading } from "../client/hostReading.ts";

const OFF = "This host can't compose the morning brief yet.";

export function BriefView() {
  const { refresh } = useSourceWithRefresh();
  const read = useRead("brief", (s) => (s.brief ? s.brief() : Promise.reject(new OperatorError("unavailable", OFF))));
  // Opening the brief reads only: it records no look and acknowledges nothing (Zen launchpad plan, zen-handoffs).
  if (!read.data && read.state === "error") return <Failed error={read.error} />;
  return (
    <>
      <Stale read={read} />
      {read.state === "error" && <button className="btn" onClick={refresh}>Refresh brief</button>}
      <Today brief={read.data ?? null} />
    </>
  );
}

/** The day at a glance, then what happened, folded. The greeting and the way to the list stand at once; `brief` is null until the host has answered. */
function Today({ brief }: { brief: Brief | null }) {
  const voice = useVoice();
  const priority = useWorkPriority();
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const board = useRead("board", (s) => s.board());
  const now = brief ? new Date(brief.at) : new Date();
  const projects = portfolio.data?.projects ?? [];
  const projectOf = (slug: string) => projects.find((project) => project.slug === slug) ?? null;
  const reading = !brief || [priority, portfolio, board].some(({ state, data }) => !data && state === "reading");
  const glance = briefGlance({ projects, next: priority.data?.next ?? null, board: board.data ?? null, since: brief?.since ?? now.toISOString(), now });
  const words = portfolio.data ? glanceWords(glance) : "Arcadia can't read your projects right now.";
  const row = (slug: string, children: ReactNode) => {
    const project = projectOf(slug);
    return (
      <Scope key={slug} as="li" kind="project" brand={project?.brand ?? null}>
        <TapFold title={<ProjectName project={project} />}><div className="stack brief-more">{children}</div></TapFold>
      </Scope>
    );
  };
  return (
    <article className="brief zen next-step" aria-labelledby="brief-hello">
      <header className="panel stack todo-head">
        <h1 id="brief-hello" className="t-display zen-sentence">{greeting(now)}</h1>
        <p className="zen-line" aria-busy={reading || undefined}>{reading ? "One moment." : words}</p>
        <a className="btn btn-primary btn-large" href={href({ name: "todo" })}>Go through my to-do list</a>
      </header>
      {!reading && !!glance.urgent?.length && (
        <Group title="Needs you soon">
          {glance.urgent.map(({ project, step, says, more }) => row(project, <>
            <p className="t-heading">{plainTitle(step.title)}</p>
            <p>{says.join(" ")}</p>
            {more > 0 && <p className="t-small">{more === 1 ? "One more here is waiting too." : `${more} more here are waiting too.`}</p>}
            <a className="btn" href={priorityHref({ target: step.target, project } as Parameters<typeof priorityHref>[0])}>Open it</a>
          </>))}
        </Group>
      )}
      {!reading && glance.moving.length > 0 && (
        <Group title="Moving">
          {glance.moving.map(({ project, now: working, done }) => row(project, <>
            {working.length > 0 && <Named title="At work on" titles={working} />}
            {done.length > 0 && <Named title="Finished" titles={done} />}
            <a className="btn" href={href({ name: "project", slug: project, tab: "map", sheet: null })}>Open the project</a>
          </>))}
        </Group>
      )}
      {!reading && !!glance.aside?.length && (
        <Group title="Set aside a while ago">
          {glance.aside.map(({ project, titles, more, days }) => row(project, <>
            <Named title={`Set aside ${days} days ago`} titles={titles} />
            {more > 0 && <p className="t-small">{more === 1 ? "And one more." : `And ${more} more.`}</p>}
            <a className="btn" href={href({ name: "board", step: null, home: "full" })}>See what you set aside</a>
          </>))}
        </Group>
      )}
      {brief && <section className="panel tap-rows" aria-label="What happened">
        <TapFold title="What happened since you last looked" starts={!!voice}><BriefPanel brief={brief} hello={reading ? null : `${greeting(now)} ${words}`} /></TapFold>
      </section>}
    </article>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="panel stack brief-group" aria-labelledby={id}>
      <h2 className="t-title" id={id}>{title}</h2>
      <ul className="next-list tap-rows">{children}</ul>
    </section>
  );
}

function Named({ title, titles }: { title: string; titles: string[] }) {
  return <div className="stack brief-named"><p className="t-small">{title}</p>{titles.map((name, index) => <p key={index}>{plainTitle(name)}</p>)}</div>;
}

/** What happened, in the host's words. `hello` is what stands at the top of the screen, null until it is known. */
function BriefPanel({ brief, hello }: { brief: Brief; hello: string | null }) {
  const voice = useVoice();
  const said = useRef(false);
  const { reading, note, read } = useHostReading();
  const hearing = reading !== "idle";
  const first = brief.needYou[0];
  // The words heard are the words shown.
  const spoken = [hello, ...brief.lines].filter(Boolean).join(" ");

  // With voice on, opening the brief reads it once (spoken with read-back on, captioned and announced with it off).
  useEffect(() => {
    if (!voice || said.current || hello === null) return;
    said.current = true;
    voice.say(spoken);
  }, [voice, spoken, hello]);
  useEffect(() => () => stopSpeaking(), []);

  // Arcadia's own voice, played here; a second press stops it.
  const hear = () => read(spoken);

  return (
      <div className="stack brief-panel">
        <div className="stack brief-lines" style={{ gap: "var(--space-gap-tight)" }}>
          {brief.lines.map((line) => (
            <p key={line} style={{ margin: 0 }}>
              {line}
            </p>
          ))}
        </div>
        {brief.moreScheduled && <details className="activity-earlier">
          <summary className="activity-fold spread panel-sunken">
            {brief.moreScheduled.length} more scheduled {brief.moreScheduled.length === 1 ? "result" : "results"}
            <span className="chevron" aria-hidden="true" />
          </summary>
          <div className="activity-detail stack">{brief.moreScheduled.map((line, i) => <p key={i}>{line}</p>)}</div>
        </details>}
        <div className="row brief-actions">
          {first && (
            <a className="btn grow" href={first.kind === "step" ? href({ name: "board", step: null, focus: { kind: "step", id: first.id } }) : askHref(first.id)}>
              Show me
            </a>
          )}
          <button type="button" className="btn" aria-pressed={hearing} aria-busy={reading === "voicing" || undefined} onClick={hear}>
            {reading === "voicing" ? "Getting the voice ready… Stop" : hearing ? "■ Stop" : "▶ Hear it"}
          </button>
        </div>
        {/* Always mounted, so a screen reader hears why Arcadia's voice didn't play. */}
        <p className="t-small muted brief-voice-note" role="status" style={{ margin: 0 }}>
          {note ?? ""}
        </p>
      </div>
  );
}
