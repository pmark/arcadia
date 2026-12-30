/**
 * Plugins (#/plugins): what this Arcadia does that another operator's doesn't.
 * Work the plugins on offer is first, because that is what the operator comes
 * back for; then each plugin, one row opened in place, with what it adds and
 * its switch; then adding one from a folder, folded away.
 *
 * The page says what a plugin may touch before it can be turned on, and turning
 * on sends back the fingerprint of the files it showed (docs/plugins.md).
 */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useRead } from "../client/data.tsx";
import { usePlugins } from "../client/plugins.ts";
import { href } from "../client/router.ts";
import { Reading } from "../components/Reading.tsx";
import { personaName } from "../contract/personaNames.ts";
import type { PluginConnectionView, PluginStarted, PluginView } from "../contract/plugins.ts";

/** A plug: a body with two pins. */
export function PluginGlyph({ size = "sm" }: { size?: "sm" | "md" }) {
  return (
    <svg className={`glyph sz-${size}`} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M5.5 1.8 V5 M10.5 1.8 V5 M3.5 5 H12.5 V7.5 A4.5 4.5 0 0 1 3.5 7.5 Z M8 12 V14.2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

type Api = ReturnType<typeof usePlugins>;
type ProjectName = { slug: string; title: string };

/** Runs one press at a time and keeps its refusal in words beside the control. */
function usePress() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  const press = async (work: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, error, press };
}

const Problem = ({ text }: { text: string | null }) => (text ? <p className="t-small plugin-problem" role="alert">{text}</p> : null);

export function PluginsPage() {
  const api = usePlugins();
  const portfolio = useRead("portfolio", (s) => s.portfolio());
  const [open, setOpen] = useState<string | null>(null);
  const projects: ProjectName[] = (portfolio.data?.projects ?? []).map(({ slug, title }) => ({ slug, title }));
  const { view, state, problem } = api;
  if (state === "reading") return <Reading what="your plugins" />;
  const toggle = (key: string) => setOpen(open === key ? null : key);
  const on = view?.plugins.filter((plugin) => plugin.state === "on") ?? [];
  const starts = on.flatMap((plugin) => plugin.starts.map((start) => ({ plugin, start })));
  return (
    <div className="plugins-page stack">
      <header className="panel stack plugins-head">
        <h1 className="t-title">Plugins</h1>
        <p className="t-small">Ways of working that are yours, kept apart from Arcadia itself.</p>
      </header>
      {!view ? (
        <p className="panel" role={state === "error" ? "alert" : undefined}>{state === "error" ? problem : "This Arcadia is too old for plugins. Update it, then come back."}</p>
      ) : (
        <>
          {starts.length > 0 && (
            <section className="panel stack" aria-labelledby="plugins-start">
              <h2 id="plugins-start" className="t-heading">Start work</h2>
              {!view.canStart && <p className="t-small">Starting work from the app is off on this host.</p>}
              {view.canStart && (
                <ul role="list" className="plugin-rows">
                  {starts.map(({ plugin, start }) => {
                    const key = `start:${plugin.id}:${start.id}`;
                    return (
                      <Row key={key} name={start.label} fact={plugin.title} glance={personaName(start.persona)} open={open === key} onToggle={() => toggle(key)}>
                        <StartForm plugin={plugin} start={start} projects={projects.filter(({ slug }) => plugin.projects === null || plugin.projects.includes(slug))} run={api.start} />
                      </Row>
                    );
                  })}
                </ul>
              )}
            </section>
          )}
          <section className="panel stack" aria-labelledby="plugins-all">
            <h2 id="plugins-all" className="t-heading">Your plugins</h2>
            {!view.canChange && (
              <p className="t-small">
                Opened this way, Arcadia can't tell that a press is yours, so nothing can be changed here. Open the app at its Tailscale address, on a host that knows your Tailscale login (ARCADIA_OPERATOR_LOGIN), or use <code className="plugin-runs">arcadia loop plugin</code> in your terminal.
              </p>
            )}
            {view.plugins.length === 0 ? (
              <p className="t-small plugin-quiet">None yet.</p>
            ) : (
              <ul role="list" className="plugin-rows">
                {view.plugins.map((plugin) => (
                  <Row key={plugin.id} name={plugin.title} fact={plugin.source === "built-in" ? "Comes with Arcadia" : "Added here"} glance={STATE_WORD[plugin.state]} open={open === plugin.id} onToggle={() => toggle(plugin.id)}>
                    <Detail plugin={plugin} projects={projects} change={api.change} canChange={view.canChange} />
                  </Row>
                ))}
              </ul>
            )}
          </section>
          {view.canChange && <AddPlugin api={api} onAdded={setOpen} />}
        </>
      )}
    </div>
  );
}

const STATE_WORD: Record<PluginView["state"], string> = { on: "On", off: "Off", changed: "Changed", broken: "Can't be read" };

function Row({ name, fact, glance, open, onToggle, children }: { name: string; fact: string; glance: string; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  const id = useId();
  return (
    <li className="panel-sunken plugin-row">
      <button type="button" className="row plugin-line" aria-expanded={open} aria-controls={open ? id : undefined} onClick={onToggle}>
        <span className="t-heading grow plugin-name">{name}</span>{" "}
        <span className="t-small plugin-quiet plugin-fact">{fact}</span>{" "}
        <span className="t-small">{glance}</span>
        <span className="chevron" aria-hidden="true" />
      </button>
      {open && (
        <div id={id} className="stack plugin-body">
          {children}
        </div>
      )}
    </li>
  );
}

function StartForm({ plugin, start, projects, run }: { plugin: PluginView; start: PluginView["starts"][number]; projects: ProjectName[]; run: Api["start"] }) {
  const id = useId();
  const [input, setInput] = useState("");
  const [picked, setPicked] = useState("");
  const [started, setStarted] = useState<PluginStarted | null>(null);
  const { busy, error, press } = usePress();
  const project = picked || (projects.length === 1 ? projects[0].slug : "");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!input.trim() || !project) return;
    void press(async () => {
      setStarted(await run({ id: plugin.id, start: start.id, project, input }));
      setInput((now) => (now === input ? "" : now)); // words typed while it was starting stay
    });
  };
  return (
    <form className="stack" onSubmit={submit}>
      <div>
        <label className="t-label field-label" htmlFor={`${id}-input`}>{start.prompt}</label>
        <textarea id={`${id}-input`} className="field" rows={3} maxLength={3000} value={input} onChange={(e) => setInput(e.target.value)} />
      </div>
      <div>
        <label className="t-label field-label" htmlFor={`${id}-project`}>Project to keep it in</label>
        <select id={`${id}-project`} className="select" value={project} onChange={(e) => setPicked(e.target.value)}>
          {!project && <option value="">Pick a project</option>}
          {projects.map(({ slug, title }) => (
            <option key={slug} value={slug}>{title}</option>
          ))}
        </select>
      </div>
      {start.allowTools.length > 0 && <p className="t-small plugin-quiet">{personaName(start.persona)} searches and reads the web without asking you.</p>}
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={busy || !input.trim() || !project}>{busy ? "Starting" : start.label}</button>
      </div>
      <Problem text={error} />
      <p role="status" className="t-small plugin-status">
        {started && (
          <>
            {personaName(start.persona)} is on it. <a href={href({ name: "project", slug: started.project, tab: "map", sheet: { kind: "thread", id: `task:${started.taskId}` } })}>Open {started.title}</a>
          </>
        )}
      </p>
    </form>
  );
}

function Detail(props: { plugin: PluginView; projects: ProjectName[]; change: Api["change"]; canChange: boolean }) {
  const pressing = usePress();
  // A new fingerprint is a new thing to read: choices made about the old files don't carry over, but why a press was refused does.
  return <Choices key={props.plugin.fingerprint} {...props} {...pressing} />;
}

function Choices({ plugin, projects, change, canChange, busy, error, press }: Parameters<typeof Detail>[0] & ReturnType<typeof usePress>) {
  const [some, setSome] = useState(plugin.projects !== null);
  const [chosen, setChosen] = useState<string[]>(plugin.projects ?? []);
  const [removing, setRemoving] = useState(false);
  const name = useId();
  const on = plugin.state === "on";
  const scope = some ? chosen : null;
  const moved = JSON.stringify([...(scope ?? ["*"])].sort()) !== JSON.stringify([...(plugin.projects ?? ["*"])].sort());
  const turnOn = () => press(() => change({ op: "on", id: plugin.id, fingerprint: plugin.fingerprint, projects: scope }));
  const removable = plugin.source === "added";
  return (
    <>
      {plugin.state === "broken" && <p className="plugin-problem">It can't be used: {plugin.problem}</p>}
      {plugin.state === "changed" && <p>Its files changed after you turned it on, so Arcadia stopped using it. Read what it adds now, then turn it on again.</p>}
      {plugin.summary && <p>{plugin.summary}</p>}
      {plugin.state !== "broken" && <Adds plugin={plugin} />}
      {!canChange && on && <p className="t-small">On for {plugin.projects?.map((slug) => projects.find((item) => item.slug === slug)?.title ?? slug).join(", ") ?? "every project"}.</p>}
      {canChange && plugin.state !== "broken" && (
        <>
          <fieldset className="choice-row">
            <legend className="t-label">Where it applies</legend>
            <label>
              <input type="radio" name={name} checked={!some} onChange={() => setSome(false)} /> Every project
            </label>
            <label>
              <input type="radio" name={name} checked={some} onChange={() => setSome(true)} /> Only some
            </label>
          </fieldset>
          {some && (
            <fieldset className="choice-row" aria-label="Projects">
              {projects.map(({ slug, title }) => (
                <label key={slug}>
                  <input type="checkbox" checked={chosen.includes(slug)} onChange={(e) => setChosen(e.target.checked ? [...chosen, slug] : chosen.filter((item) => item !== slug))} /> {title}
                </label>
              ))}
            </fieldset>
          )}
        </>
      )}
      {canChange && <div className="row plugin-actions">
        {plugin.state !== "broken" && !on && (
          <button type="button" className="btn btn-primary" disabled={busy || (some && chosen.length === 0)} onClick={() => void turnOn()}>Turn on</button>
        )}
        {on && moved && (
          <button type="button" className="btn btn-primary" disabled={busy || (some && chosen.length === 0)} onClick={() => void turnOn()}>Save projects</button>
        )}
        {plugin.recorded && (
          <button type="button" className="btn" disabled={busy} onClick={() => void press(() => change({ op: "off", id: plugin.id }))}>Turn off</button>
        )}
        {removable && !removing && (
          <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => setRemoving(true)}>Remove</button>
        )}
        {removable && removing && (
          <button type="button" className="btn" autoFocus disabled={busy} onClick={() => void press(() => change({ op: "remove", id: plugin.id }))}>Remove {plugin.title}</button>
        )}
      </div>}
      {removing && <p className="t-small plugin-quiet">Arcadia stops using it and keeps a copy of its folder.</p>}
      <Problem text={error} />
    </>
  );
}

/** What it adds, in the operator's words: rules, skills, starts and connections, each only when it has some. */
function Adds({ plugin }: { plugin: PluginView }) {
  const { rules, skills, starts, connections, others } = plugin;
  if (!rules && !skills.length && !starts.length && !connections.length && !others.length) return <p className="t-small plugin-quiet">It adds nothing yet.</p>;
  return (
    <dl className="plugin-adds">
      {starts.length > 0 && (
        <>
          <dt className="t-label">Starts work</dt>
          {starts.map((start) => (
            <dd key={start.id}>
              <span className="plugin-name">{start.label}</span>
              {start.allowTools.length > 0 && <span className="t-small plugin-quiet plugin-about">{personaName(start.persona)} searches and reads the web without asking you.</span>}
              <details className="plugin-skill">
                <summary className="t-small">What {personaName(start.persona)} is told: {start.label}</summary>
                <p className="t-small">The task is “{start.title}”{start.skill && `, following ${start.skill}`}. It's done when:</p>
                <ul className="t-small">
                  {start.acceptance.map((item) => <li key={item}>{item}</li>)}
                </ul>
              </details>
            </dd>
          ))}
        </>
      )}
      {skills.length > 0 && (
        <>
          <dt className="t-label">Skills agents can follow</dt>
          {skills.map((skill) => (
            <dd key={skill.name}>
              <span className="plugin-name">{skill.name}</span>
              {skill.description && <span className="t-small plugin-quiet plugin-about">{skill.description}</span>}
              <details className="plugin-skill">
                <summary className="t-small">Read {skill.name}</summary>
                <p className="t-small plugin-rules">{skill.text}</p>
              </details>
            </dd>
          ))}
        </>
      )}
      {rules && (
        <>
          <dt className="t-label">Rules every agent gets</dt>
          <dd className="plugin-rules">{rules}</dd>
        </>
      )}
      {connections.length > 0 && (
        <>
          <dt className="t-label">Connections</dt>
          {connections.map((connection) => (
            <dd key={connection.name}>
              <Connection connection={connection} />
            </dd>
          ))}
        </>
      )}
      {others.length > 0 && (
        <>
          <dt className="t-label">Other files</dt>
          <dd className="t-small plugin-runs">{others.join(", ")}</dd>
        </>
      )}
    </dl>
  );
}

function Connection({ connection: c }: { connection: PluginConnectionView }) {
  return (
    <div className="stack plugin-connection">
      <span className="plugin-name">{c.name}</span>
      <code className="t-small plugin-runs">{c.runs}</code>
      {c.settings.length > 0 && <span className="t-small">Started with {c.settings.join(", ")}.</span>}
      <span className="t-small">{c.kind === "program" ? "Runs on this computer as you, with your access. Turn it on only if you trust who made it." : "Sends what agents ask it to a service on the web."}</span>
      <span className="t-small">{c.allow.length ? `Agents use ${c.allow.join(", ")} without asking. Anything else asks you.` : "Every use asks you."}</span>
      {c.missing.length > 0 && <span className="t-small">Not set on this computer yet: {c.missing.join(", ")}. Agents work without this connection until then.</span>}
    </div>
  );
}

function AddPlugin({ api, onAdded }: { api: Api; onAdded: (id: string) => void }) {
  const [folder, setFolder] = useState("");
  const [added, setAdded] = useState<string | null>(null);
  const { busy, error, press } = usePress();
  const waiting = api.view?.plugins.find((item) => item.id === added && item.state === "off");
  const known = useRef(api.view);
  useEffect(() => {
    known.current = api.view;
  }, [api.view]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!folder.trim()) return;
    setAdded(null);
    void press(async () => {
      const before = new Map(known.current?.plugins.map((item) => [item.id, item.fingerprint]));
      const next = await api.change({ op: "add", folder });
      const plugin = next.plugins.find((item) => item.source === "added" && before.get(item.id) !== item.fingerprint);
      setFolder("");
      setAdded(plugin?.id ?? null);
      if (plugin) onAdded(plugin.id);
    });
  };
  return (
    <details className="panel tool-fold">
      <summary>
        <h2>Add a plugin</h2>
        <span className="chevron" aria-hidden="true" />
      </summary>
      <form className="stack" onSubmit={submit}>
        <p className="t-small">Give the folder on the computer Arcadia runs on. Arcadia takes a copy and leaves it off until you've read it.</p>
        <div className="field-with-button">
          <label>
            <span className="t-label">Folder</span>
            <input type="text" value={folder} placeholder="~/plugins/my-plugin" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => setFolder(e.target.value)} />
          </label>
          <button type="submit" className="btn" disabled={busy || !folder.trim()}>{busy ? "Adding" : "Add plugin"}</button>
        </div>
        <Problem text={error} />
        <p role="status" className="t-small plugin-status">{waiting && `${waiting.title} is added and still off. Read what it adds, then turn it on.`}</p>
      </form>
    </details>
  );
}
