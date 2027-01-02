/**
 * The portfolio's Settings (docs/design/settings/README.md §4.2): the settings
 * every project shares, one line per row, each opening in place, each with
 * its own link (#/settings/:row[/:field], design/settingsRows.ts). Opening or
 * closing a row replaces the address, so Back leaves Settings.
 *
 * Rows: Autopilot (its own switch), Coding agents, Agent names, Push channels, how often pings go out and
 * the app address. Every save goes through the host's loop
 * (updatePortfolioSettings) and its checks, reads the change back first and
 * offers Undo after. Keys are never shown or typed here: a row says only
 * whether a key is set, and where to put it.
 */
import { useEffect, useState } from "react";
import { DIGEST_MAX_MINUTES, PERSONA_NAME_MAX, type AgentModelDefaults, type AgentSettings, type AgentSettingsView, type ModelChoice, type OperatorSource, type PersonaId, type PersonaNameRow, type PortfolioSettings, type PortfolioSettingsPatch } from "../contract/operator.ts";
import { DEFAULT_PINGS, PING_KINDS, type PingChoices, type PingKind } from "../../../../src/loop/pingKinds.ts";
import { useRead, useWrite } from "../client/data.tsx";
import { saveWorld, worldOn } from "../client/oneScreen.ts";
import { saveHome, useSavedHome } from "../client/zen.ts";
import { LoopSwitch } from "../components/LoopSwitch.tsx";
import { WayPanel } from "../components/WayPanel.tsx";
import { Failed, Reading, Stale } from "../components/Reading.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { fieldDomId, PORTFOLIO_FIELDS, PORTFOLIO_ROWS, portfolioSettingsHref, resolvePortfolioField, resolvePortfolioRow, rowDomId, type PortfolioRow } from "../design/settingsRows.ts";
import { Chevron } from "../components/Chevron.tsx";
import { FilingRow } from "./FilingTest.tsx";
import { Confirm, readBack, RowForm, UNDO_MS, useRowSave, type Saved } from "./Settings.tsx";

export const PORTFOLIO_LABEL: Record<PortfolioRow, string> = {
  autopilot: "Autopilot",
  triage: "Triage",
  starts: "Agents' steps",
  agents: "Coding agents",
  models: "Models and effort",
  names: "Agent names",
  push: "Push channels",
  pings: "What pings me",
  digest: "Ping at most",
  filing: "Message filing",
  "app-link": "App address"
};

/** The digest windows a row offers, in minutes. */
export const DIGEST_CHOICES = [0, 15, 60, 240] as const;

export function digestWords(minutes: number): string {
  if (minutes === 0) return "every card, as it comes";
  if (minutes === 60) return "once an hour";
  if (minutes % 60 === 0) return `once every ${minutes / 60} hours`;
  return `once every ${minutes} minutes`;
}

/** Whether the push row is usable as set: a channel that is on but can't send is a failure (crimson ✕), never a question. */
export function pushProblem(s: PortfolioSettings): string | null {
  if (s.keysProblem) return s.keysProblem;
  if (s.push.pushover.enabled && !s.push.pushover.keysSet) return `Pushover is on but its keys are missing from ${s.secretsFile}.`;
  if (s.push.ntfy.enabled && !s.push.ntfy.topic) return "ntfy is on but has no topic.";
  return null;
}

export function pushLine(s: PortfolioSettings): string {
  const on = (b: boolean) => (b ? "on" : "off");
  return `ntfy ${on(s.push.ntfy.enabled)} · Discord ${on(s.push.discord.enabled)} · Pushover ${on(s.push.pushover.enabled)}`;
}

const labelOf = (agents: AgentSettingsView, id: string) => agents.available.find((a) => a.id === id)?.label ?? id;

/** "Codex first, then Claude Code", or "Claude Code and Codex take turns". */
export function agentsWords(value: AgentSettings, agents: AgentSettingsView): string {
  const names = value.order.map((id) => labelOf(agents, id));
  if (names.length === 0) return "none";
  if (names.length === 1) return `${names[0]} only`;
  return value.split === "take-turns" ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)} take turns` : `${names[0]} first, then ${names.slice(1).join(", then ")}`;
}

/** "sonnet, high effort", "its own default model, low effort", or "its own default". */
export function modelChoiceWords(choice: ModelChoice | undefined): string {
  if (!choice?.model && !choice?.effort) return "its own default";
  return `${choice.model ?? "its own default model"}${choice.effort ? `, ${choice.effort} effort` : ""}`;
}

/** "Claude Code: sonnet, high effort; Rowan on opus · Codex: low effort", or "Each agent's own default" when none is set. */
export function modelsWords(agents: AgentSettingsView, models: AgentSettings["models"] = agents.models): string {
  const set = agents.available.filter((a) => a.models && (models?.[a.id]?.tasks || models?.[a.id]?.rowan));
  if (set.length === 0) return "Each agent's own default";
  const short = (choice: ModelChoice) => [choice.model, choice.effort && `${choice.effort} effort`].filter(Boolean).join(", ");
  return set
    .map((a) => {
      const { tasks, rowan } = models![a.id];
      return `${a.label}: ${tasks ? short(tasks) : "its own default"}${rowan ? `; Rowan on ${short(rowan)}` : ""}`;
    })
    .join(" · ");
}

/** "Rowan is Relay" for each renamed agent, or "The shipped names" when none is. */
export function namesWords(rows: readonly PersonaNameRow[]): string {
  const renamed = rows.filter((r) => r.name !== r.defaultName);
  return renamed.length ? renamed.map((r) => `${r.defaultName} is ${r.name}`).join(", ") : "The shipped names";
}

/** What keeps an agent from taking work now, in plain words, or null. */
export function agentState(agent: AgentSettingsView["available"][number]): string | null {
  if (agent.problem) return agent.problem;
  if (!agent.limitedUntil) return null;
  return `${agent.label} is out of usage until ${new Date(agent.limitedUntil).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}.`;
}

const startWords = (on: boolean) => on ? "Start by themselves, except deploys" : "Wait for your press";

/** A row's closed line: its value in plain words, and a problem when it can't be used as set. */
export function portfolioLine(row: Exclude<PortfolioRow, "autopilot">, s: PortfolioSettings): { value: string; problem: string | null } {
  switch (row) {
    case "triage":
      return { value: s.triage === undefined ? "Update the Arcadia checkout to choose" : s.triage ? "On" : "Off", problem: null };
    case "starts":
      return { value: s.startSteps === undefined ? "Update the Arcadia checkout to choose" : startWords(s.startSteps), problem: null };
    case "agents": {
      if (!s.agents) return { value: "Update the Arcadia checkout to choose", problem: null };
      const { order, available } = s.agents;
      // Being out of usage is normal and passes by itself; an agent that is on but can't run is a problem.
      const broken = available.find((a) => order.includes(a.id) && a.problem);
      return { value: broken?.problem ?? agentsWords(s.agents, s.agents), problem: broken?.problem ?? null };
    }
    case "models":
      return { value: s.agents ? modelsWords(s.agents) : "Update the Arcadia checkout to choose", problem: null };
    case "names":
      return { value: s.personaNames ? namesWords(s.personaNames) : "Update the Arcadia checkout to rename", problem: null };
    case "push": {
      const problem = pushProblem(s);
      return { value: problem ?? pushLine(s), problem };
    }
    case "pings":
      return { value: s.pings ? pingsLine(s.pings) : "Update the Arcadia checkout to choose", problem: null };
    case "digest":
      return { value: `${digestWords(s.digestEveryMinutes)}${s.quietNights ? ", quiet at night" : ""}`, problem: null };
    case "filing":
      return { value: "Asks you when the project isn't clear", problem: null };
    case "app-link":
      return s.appUrl ? { value: s.appUrl, problem: null } : { value: "Not set: pings carry no link", problem: null };
  }
}

export function PortfolioSettingsView({ row, field }: { row: string | null; field: string | null }) {
  return (
    <div className="stack-group settings-page">
      {!row && <HomeSetting />}
      <SharedSettings row={row} field={field} />
    </div>
  );
}

function HomeSetting() {
  const saved = useSavedHome();
  const [rovers, setRovers] = useState(worldOn);
  const home = saved === "full" ? "full" : rovers ? "rovers" : "zen";
  return (
    <section className="panel row" aria-label="Home on this device">
      <span className="grow">Home on this device</span>
      <span className="seg">
        {(["rovers", "zen", "full"] as const).map((choice) => (
          <button key={choice} type="button" aria-pressed={home === choice} onClick={() => {
            saveHome(choice === "full" ? "full" : "zen");
            if (choice !== "full") {
              saveWorld(choice === "rovers");
              setRovers(choice === "rovers");
            }
            const url = new URL(window.location.href);
            // A link that named a home would choose it again on the next load.
            if (url.searchParams.has("zen") || url.searchParams.has("world")) {
              url.searchParams.delete("zen");
              url.searchParams.delete("world");
              window.history.replaceState(window.history.state, "", url);
            }
          }}>{choice === "rovers" ? "Rovers" : choice === "zen" ? "Calm view" : "Full view"}</button>
        ))}
      </span>
    </section>
  );
}

function SharedSettings({ row, field }: { row: string | null; field: string | null }) {
  const settings = useRead("settings:portfolio", (s) => (s.portfolioSettings ? s.portfolioSettings() : Promise.reject(new Error("This host's loop can't show shared settings yet; update the Arcadia checkout."))));
  const sw = useRead("loop", (s) => s.loopSwitch());
  const linked = resolvePortfolioRow(row);
  const [open, setOpen] = useState<PortfolioRow | null>(linked);
  const [saved, setSaved] = useState<{ row: PortfolioRow; words: string; undo: (() => Promise<unknown>) | null } | null>(null);
  const [undone, setUndone] = useState<PortfolioRow | null>(null);
  const { run, busy, error } = useWrite();
  // An editor starts from the saved value, so it waits for the host's own answer, not what was last read.
  const ready = settings.data !== undefined && settings.state !== "reading";

  // A link opens its row, scrolls to it and focuses its field, once the values are in.
  useEffect(() => {
    setOpen(linked);
    if (!linked || !ready) return;
    const target = resolvePortfolioField(linked, field) ?? PORTFOLIO_FIELDS[linked][0];
    const frame = requestAnimationFrame(() => {
      document.getElementById(rowDomId(linked))?.scrollIntoView?.({ block: "nearest" });
      document.getElementById(fieldDomId(linked, target))?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [linked, field, ready]);

  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [saved]);

  const toggle = (r: PortfolioRow) => {
    const next = open === r ? null : r;
    setOpen(next);
    window.history.replaceState(null, "", next ? portfolioSettingsHref(next) : portfolioSettingsHref());
  };
  const done = (r: PortfolioRow, words: string, undo: (() => Promise<unknown>) | null) => {
    setSaved({ row: r, words, undo });
    setOpen(null);
    window.history.replaceState(null, "", portfolioSettingsHref());
  };

  if (!settings.data || !ready) return settings.state === "error" ? <Failed error={settings.error} /> : <Reading what="the shared settings" />;
  const s = settings.data;

  return (
    <section className="stack settings" aria-labelledby="portfolio-settings-title">
      <h1 id="portfolio-settings-title" className="t-heading on-sky">
        Settings shared by every project
      </h1>
      <Stale read={settings} />
      {row && !linked && (
        <p className="t-small settings-gone" role="status">
          That setting isn't here any more.
        </p>
      )}
      <ul className="settings-rows panel" role="list">
        {PORTFOLIO_ROWS.map((r) => {
          const isOpen = open === r;
          const line =
            r === "autopilot"
              ? { value: sw.data ? (sw.data.on ? "On" : sw.data.killed ? "Off, OFF switch set" : "Off") : "…", problem: null }
              : portfolioLine(r, s);
          return (
            <li key={r} id={rowDomId(r)} className="settings-row" data-open={isOpen || undefined}>
              <button type="button" className="settings-line" aria-expanded={isOpen} aria-controls={`${rowDomId(r)}-body`} onClick={() => toggle(r)}>
                {line.problem && <StatusGlyph status="failed" size="sm" />}
                <span className="settings-name">{PORTFOLIO_LABEL[r]}</span>
                <span className="sr-only">, </span>
                <span className="settings-value">{line.value}</span>
                <span className="sr-only">, {line.problem ? "can't be used as set" : "shared by every project"}.</span>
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
                  {r === "autopilot" && <AutopilotRow flag={sw.data?.flag ?? null} />}
                  {r === "triage" && s.triage !== undefined && <TriageRow enabled={s.triage} onSaved={(words, undo) => done(r, words, undo)} />}
                  {r === "starts" && s.startSteps !== undefined && <StartsRow enabled={s.startSteps} onSaved={(words, undo) => done(r, words, undo)} />}
                  {r === "agents" && s.agents && <AgentsRow agents={s.agents} onSaved={(words, undo) => done(r, words, undo)} />}
                  {r === "models" && s.agents && <ModelsRow agents={s.agents} onSaved={(words, undo) => done(r, words, undo)} />}
                  {r === "names" && s.personaNames && <NamesRow rows={s.personaNames} onSaved={(words, undo) => done(r, words, undo)} />}
                  {r === "push" && <PushRow settings={s} onSaved={(words, undo) => done(r, words, undo)} />}
                  {r === "pings" && s.pings && <PingsRow choices={s.pings} onSaved={(words, undo) => done(r, words, undo)} />}
                  {r === "digest" && <DigestRow settings={s} onSaved={(words, undo) => done(r, words, undo)} />}
                  {r === "filing" && <FilingRow />}
                  {r === "app-link" && <AppLinkRow settings={s} onSaved={(words, undo) => done(r, words, undo)} />}
                  <a className="ref t-small settings-link" href={portfolioSettingsHref(r)}>
                    Link to this setting
                  </a>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <StandingAllowsPanel />
      <WayPanel />
      <p className="t-small">Each project's own settings (name, standing instructions, caps) are in its Views › Settings.</p>
    </section>
  );
}

/** The rules the operator accepted and can remove. */
function StandingAllowsPanel() {
  const rules = useRead("standing-allows", (s) => (s.standingAllows ? s.standingAllows() : Promise.resolve(null)));
  const { run, busy, error } = useWrite();
  if (rules.data === null) return null;
  return (
    <section className="panel stack settings-standing" aria-labelledby="standing-allows-title">
      <h2 id="standing-allows-title" className="t-heading">
        Standing rules
      </h2>
      <p className="t-small">
        Arcadia uses these rules to answer matching requests across projects. Remove a rule to stop using it.
      </p>
      {!rules.data ? (
        rules.state === "error" ? <Failed error={rules.error} /> : <Reading what="the standing rules" />
      ) : rules.data.length === 0 ? (
        <p className="t-small">None yet.</p>
      ) : (
        <ul className="stack" role="list">
          {rules.data.map((rule) => (
            <li key={rule.id} className="row">
              <code className="grow t-small">{rule.label}</code>
              <span className="t-small">{rule.createdAt.slice(0, 10)}</span>
              <button type="button" className="btn btn-quiet" disabled={busy} aria-label={`Remove the rule ${rule.label}`} onClick={() => void run((s) => s.removeStandingAllow!(rule.id))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="t-small settings-problem" role="alert">
          Remove didn't go through: {error.message}
        </p>
      )}
    </section>
  );
}

const save = (patch: PortfolioSettingsPatch) => (src: OperatorSource) => src.updatePortfolioSettings!(patch);

function AutopilotRow({ flag }: { flag: boolean | null }) {
  return (
    <>
      <div id={fieldDomId("autopilot", "switch")} tabIndex={-1}>
        <LoopSwitch />
      </div>
      <p className="t-small">On: Arcadia starts the next steps of approved plans by itself, within each project's caps. Off: nothing new starts unless you press Start.</p>
      {flag !== null && (
        <p className="t-small">
          {flag
            ? "Host flag ARCADIA_LOOP: set ✓"
            : "Host flag ARCADIA_LOOP: not set in this app's process. Autopilot's ticks run where it is set to 1 (the loop timer); the app never sets it by itself."}
        </p>
      )}
    </>
  );
}

/** Which agents are on, and who goes first (or turns), as one save. */
function AgentsRow({ agents, onSaved }: { agents: AgentSettingsView; onSaved: Saved }) {
  const before: AgentSettings = { order: agents.order, split: agents.split };
  const [draft, setDraft] = useState(before);
  const row = useRowSave(before, onSaved);
  const write = (src: OperatorSource, value: AgentSettings) => save({ agents: value })(src);
  const toggle = (id: string, on: boolean) => setDraft((d) => ({ ...d, order: on ? [...d.order, id] : d.order.filter((other) => other !== id) }));
  const first = (id: string) => setDraft((d) => ({ split: "in-order", order: [id, ...d.order.filter((other) => other !== id)] }));
  const propose = () => row.propose(draft, readBack([{ label: "Coding agents", before: agentsWords(before, agents), after: agentsWords(draft, agents) }]));
  return (
    <RowForm save={row} onPropose={propose} onConfirm={() => void row.confirm(write)}>
      <fieldset className="stack settings-choices">
        <legend className="t-label">Agents that may build your tasks</legend>
        {agents.available.map((agent, i) => {
          const state = agentState(agent);
          return (
            <div key={agent.id} className="stack" style={{ gap: 0 }}>
              <label className="row">
                <input id={i === 0 ? fieldDomId("agents", "on") : undefined} type="checkbox" checked={draft.order.includes(agent.id)} onChange={(e) => toggle(agent.id, e.target.checked)} /> {agent.label}
              </label>
              {state && <p className={agent.problem ? "t-small settings-problem" : "t-small"}>{state}</p>}
            </div>
          );
        })}
      </fieldset>
      {draft.order.length > 1 && (
        <fieldset id={fieldDomId("agents", "split")} className="stack settings-choices" tabIndex={-1}>
          <legend className="t-label">How tasks are split</legend>
          {agents.available
            .filter((agent) => draft.order.includes(agent.id))
            .map((agent) => (
              <label key={agent.id} className="row">
                <input type="radio" name="agents-split" checked={draft.split === "in-order" && draft.order[0] === agent.id} onChange={() => first(agent.id)} /> {agent.label} first; the rest take over when it can't
              </label>
            ))}
          <label className="row">
            <input type="radio" name="agents-split" checked={draft.split === "take-turns"} onChange={() => setDraft((d) => ({ ...d, split: "take-turns" }))} /> Take turns, one task each
          </label>
        </fieldset>
      )}
      {draft.order.length === 0 && (
        <p className="t-small settings-problem" role="alert">
          Keep at least one coding agent on.
        </p>
      )}
      <p className="t-small">When an agent runs out of usage, its task carries on with the next one that is on. Applies to every project from the next task; nothing restarts.</p>
      <p className="t-small">Rowan’s chat tries enabled Claude Code and Codex agents in order. Independent pull request reviews use a separate reviewer.</p>
      <Confirm save={row} label="Save" />
    </RowForm>
  );
}

type ModelUse = keyof AgentModelDefaults;
const MODEL_USES: { use: ModelUse; label: string; said: string }[] = [
  { use: "tasks", label: "New tasks", said: "new tasks" },
  { use: "rowan", label: "Rowan", said: "Rowan" }
];

/**
 * Each agent's default model and effort, for new tasks and for Rowan. Unset is
 * the agent's own default. A task the operator asks for in words ("with a
 * smaller model") carries its own over these. Saved with the agents, checked
 * on the host against what each agent offers.
 */
function ModelsRow({ agents, onSaved }: { agents: AgentSettingsView; onSaved: Saved }) {
  const before: AgentSettings = { order: agents.order, split: agents.split, models: agents.models ?? null };
  const [draft, setDraft] = useState(before);
  const row = useRowSave(before, onSaved);
  const write = (src: OperatorSource, value: AgentSettings) => save({ agents: { ...value, models: value.models ?? null } })(src);
  const set = (agent: string, use: ModelUse, field: keyof ModelChoice, value: string) =>
    setDraft((d) => {
      const models: Record<string, AgentModelDefaults> = { ...(d.models ?? {}) };
      const choice: ModelChoice = { ...(models[agent]?.[use] ?? {}) };
      if (value) choice[field] = value;
      else delete choice[field];
      const entry: AgentModelDefaults = { ...(models[agent] ?? {}), [use]: choice.model || choice.effort ? choice : undefined };
      if (!entry.tasks) delete entry.tasks;
      if (!entry.rowan) delete entry.rowan;
      if (entry.tasks || entry.rowan) models[agent] = entry;
      else delete models[agent];
      return { ...d, models: Object.keys(models).length ? models : null };
    });
  // One read-back line per agent and use, so none is clipped.
  const lines = agents.available
    .filter((agent) => agent.models)
    .flatMap((agent) => MODEL_USES.map(({ use, said }) => ({ label: `${agent.label}, ${said}`, before: modelChoiceWords(before.models?.[agent.id]?.[use]), after: modelChoiceWords(draft.models?.[agent.id]?.[use]) })));
  const propose = () => row.propose(draft, readBack(lines));
  return (
    <RowForm save={row} onPropose={propose} onConfirm={() => void row.confirm(write)}>
      {agents.available
        .filter((agent) => agent.models)
        .map((agent) => (
          <fieldset key={agent.id} id={fieldDomId("models", agent.id)} className="stack settings-choices" tabIndex={-1}>
            <legend className="t-label">{agent.label}</legend>
            {MODEL_USES.map(({ use, label }) => {
              const choice = draft.models?.[agent.id]?.[use];
              const offered = agent.models!.offered;
              const models = choice?.model && !offered.includes(choice.model) ? [...offered, choice.model] : offered;
              const sizeOf = (name: string) => (Object.entries(agent.models!.sizes).find(([, model]) => model === name)?.[0] ?? null);
              return (
                <div key={use} className="row settings-model-choice" style={{ flexWrap: "wrap", gap: "var(--space-gap)" }}>
                  <span className="t-small" style={{ minWidth: "6rem" }}>{label}</span>
                  <label className="row">
                    <span className="sr-only">{`${agent.label} model for ${label}`}</span>
                    <select className="select" aria-label={`${agent.label} model for ${label}`} value={choice?.model ?? ""} onChange={(e) => set(agent.id, use, "model", e.target.value)}>
                      <option value="">Default model</option>
                      {models.map((name) => (
                        <option key={name} value={name}>
                          {sizeOf(name) ? `${name} (${sizeOf(name)})` : name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="row">
                    <span className="sr-only">{`${agent.label} effort for ${label}`}</span>
                    <select className="select" aria-label={`${agent.label} effort for ${label}`} value={choice?.effort ?? ""} onChange={(e) => set(agent.id, use, "effort", e.target.value)}>
                      <option value="">Default effort</option>
                      {agent.models!.efforts.map((effort) => (
                        <option key={effort} value={effort}>
                          {effort} effort
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              );
            })}
          </fieldset>
        ))}
      <p className="t-small">A task you ask for in words, such as “do this with a smaller model”, uses its own choice instead. Applies from the next task or reply; nothing restarts. Every choice stays on your plan: the spend guard still checks each start.</p>
      <p className="t-small">Rowan answers on Claude Code today, so Rowan's Codex choice applies once Rowan runs on Codex.</p>
      <Confirm save={row} label="Save" />
    </RowForm>
  );
}

/**
 * One display name per agent: the id stays fixed, so every record, route and
 * old message keeps working and shows the new name. Blank goes back to the
 * shipped name. Saved on its own, with read-back and Undo like every row.
 */
function NamesRow({ rows, onSaved }: { rows: PersonaNameRow[]; onSaved: Saved }) {
  const before: Record<string, string> = Object.fromEntries(rows.map((r) => [r.id, r.name]));
  const [draft, setDraft] = useState(before);
  const row = useRowSave(before, onSaved);
  const shown = (r: PersonaNameRow, value: Record<string, string>) => value[r.id]?.trim() || r.defaultName;
  const write = (src: OperatorSource, value: Record<string, string>, from: Record<string, string>) => {
    const changed: Partial<Record<PersonaId, string | null>> = {};
    for (const r of rows) {
      const to = shown(r, value);
      if (to !== shown(r, from)) changed[r.id] = to === r.defaultName ? null : to;
    }
    return save({ personaNames: changed })(src);
  };
  const propose = () => row.propose(draft, readBack(rows.map((r) => ({ label: `${r.role} (${r.defaultName})`, before: shown(r, before), after: shown(r, draft) }))));
  return (
    <RowForm save={row} onPropose={propose} onConfirm={() => void row.confirm(write)}>
      <fieldset className="stack settings-choices">
        <legend className="t-label">What each agent is called, everywhere you see or hear it</legend>
        {rows.map((r) => (
          <label key={r.id} className="stack">
            <span className="t-label">
              {r.role} <span className="t-small">(first called {r.defaultName})</span>
            </span>
            <input
              id={fieldDomId("names", r.id)}
              className="field"
              value={draft[r.id] ?? ""}
              maxLength={PERSONA_NAME_MAX}
              autoComplete="off"
              placeholder={r.defaultName}
              onChange={(e) => setDraft((d) => ({ ...d, [r.id]: e.target.value }))}
            />
          </label>
        ))}
      </fieldset>
      <p className="t-small">Old messages and records show the new name too; nothing stored is rewritten. You can still say the old name to talk to the coordinator. Leave a name blank to go back to the first one.</p>
      <Confirm save={row} label="Save" />
    </RowForm>
  );
}

type PushDraft = { ntfyOn: boolean; server: string; topic: string; pushoverOn: boolean; discordOn: boolean; channel: string };

function pushDraft(s: PortfolioSettings): PushDraft {
  return { ntfyOn: s.push.ntfy.enabled, server: s.push.ntfy.server, topic: s.push.ntfy.topic ?? "", pushoverOn: s.push.pushover.enabled, discordOn: s.push.discord.enabled, channel: s.push.discord.channel ?? "" };
}

/** The patch that turns `from` into `to`: only what changed. */
function pushPatch(to: PushDraft, from: PushDraft): PortfolioSettingsPatch {
  const patch: PortfolioSettingsPatch = {};
  const ntfy: NonNullable<PortfolioSettingsPatch["ntfy"]> = {};
  if (to.server.trim() !== from.server.trim()) ntfy.server = to.server.trim();
  if (to.topic.trim() !== from.topic.trim() && to.topic.trim()) ntfy.topic = to.topic.trim();
  if (to.ntfyOn !== from.ntfyOn) ntfy.enabled = to.ntfyOn;
  if (Object.keys(ntfy).length) patch.ntfy = ntfy;
  if (to.pushoverOn !== from.pushoverOn) patch.pushover = { enabled: to.pushoverOn };
  const discord: NonNullable<PortfolioSettingsPatch["discord"]> = {};
  if (to.discordOn !== from.discordOn) discord.enabled = to.discordOn;
  if (to.channel.trim() !== from.channel.trim()) discord.channel = to.channel.trim() || null;
  if (Object.keys(discord).length) patch.discord = discord;
  return patch;
}

function PushRow({ settings, onSaved }: { settings: PortfolioSettings; onSaved: Saved }) {
  const before = pushDraft(settings);
  const [draft, setDraft] = useState(before);
  const row = useRowSave(before, onSaved);
  const set = (patch: Partial<PushDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const on = (b: boolean) => (b ? "on" : "off");
  const write = (src: OperatorSource, value: PushDraft, from: PushDraft) => save(pushPatch(value, from))(src);
  const propose = () =>
    row.propose(
      draft,
      readBack([
        { label: "ntfy", before: on(before.ntfyOn), after: on(draft.ntfyOn) },
        { label: "ntfy server", before: before.server, after: draft.server.trim() },
        { label: "ntfy topic", before: before.topic, after: draft.topic.trim() || before.topic },
        { label: "Pushover", before: on(before.pushoverOn), after: on(draft.pushoverOn) },
        { label: "Discord", before: on(before.discordOn), after: on(draft.discordOn) },
        { label: "Discord channel", before: before.channel || "the bot's default", after: draft.channel.trim() || "the bot's default" }
      ])
    );
  const key = (set: boolean, names: string) =>
    set ? "Key set ✓" : `Key missing ✕. Add ${names} to ${settings.secretsFile} (owner-only, chmod 600) on the host.`;
  return (
    <RowForm save={row} onPropose={propose} onConfirm={() => void row.confirm(write)}>
      <fieldset className="stack settings-choices">
        <legend className="t-label">ntfy (the ntfy app on the phone)</legend>
        <label className="row">
          <input id={fieldDomId("push", "ntfy")} type="checkbox" checked={draft.ntfyOn} onChange={(e) => set({ ntfyOn: e.target.checked })} /> Send pings to ntfy
        </label>
        <label className="stack">
          <span className="t-label">Server</span>
          <input className="field" value={draft.server} spellCheck={false} autoCapitalize="off" onChange={(e) => set({ server: e.target.value })} />
        </label>
        <label className="stack">
          <span className="t-label">Topic (keep it private: anyone who knows it can read these pings)</span>
          <input className="field" value={draft.topic} spellCheck={false} autoCapitalize="off" placeholder="Picked for you" onChange={(e) => set({ topic: e.target.value })} />
        </label>
        <p className="t-small">{settings.push.ntfy.keySet ? "Access token set ✓" : "No access token (only a protected topic or private server needs one: ARCADIA_NTFY_TOKEN)."}</p>
      </fieldset>
      <fieldset className="stack settings-choices">
        <legend className="t-label">Pushover</legend>
        <label className="row">
          <input id={fieldDomId("push", "pushover")} type="checkbox" checked={draft.pushoverOn} onChange={(e) => set({ pushoverOn: e.target.checked })} /> Send pings to Pushover
        </label>
        <p className="t-small">{key(settings.push.pushover.keysSet, "ARCADIA_PUSHOVER_USER and ARCADIA_PUSHOVER_TOKEN")}</p>
      </fieldset>
      <fieldset className="stack settings-choices">
        <legend className="t-label">Discord</legend>
        <label className="row">
          <input id={fieldDomId("push", "discord")} type="checkbox" checked={draft.discordOn} onChange={(e) => set({ discordOn: e.target.checked })} /> Send each digest as one Discord ping
        </label>
        <label className="stack">
          <span className="t-label">Channel alias (blank: the bot's default channel)</span>
          <input className="field" value={draft.channel} spellCheck={false} autoCapitalize="off" onChange={(e) => set({ channel: e.target.value })} />
        </label>
      </fieldset>
      {settings.keysProblem && (
        <p className="t-small settings-problem" role="alert">
          {settings.keysProblem}
        </p>
      )}
      <p className="t-small">A project can follow these, keep quiet, or pick some of them, in its own Settings.</p>
      <Confirm save={row} label="Save" />
    </RowForm>
  );
}

/** Every kind of news, in the operator's words; the ones only they can move come first. */
const PING_WORDS: Record<PingKind, string> = {
  merge: "A change is ready for me to merge",
  stopped: "A project has stopped until I answer",
  broken: "Something live is broken for customers",
  setup: "Arcadia itself has stopped",
  dates: "A date is close, or something I put off is back",
  questions: "Every other question",
  permission: "An agent asks permission for a technical step",
  reminders: "Reminders about a merge I already heard of",
  done: "Work that finished",
  agents: "Notes agents send about their own work"
};

export function pingsLine(choices: PingChoices): string {
  const on = PING_KINDS.filter((kind) => choices[kind]).length;
  return on === 0 ? "Nothing" : PING_KINDS.every((kind) => choices[kind] === DEFAULT_PINGS[kind]) ? "Only what needs me" : `${on} of ${PING_KINDS.length} kinds of news`;
}

function PingsRow({ choices, onSaved }: { choices: PingChoices; onSaved: Saved }) {
  const [draft, setDraft] = useState(choices);
  const row = useRowSave(choices, onSaved);
  const words = (on: boolean) => on ? "on" : "off";
  const changed = (to: PingChoices, from: PingChoices): Partial<PingChoices> => Object.fromEntries(PING_KINDS.filter((kind) => to[kind] !== from[kind]).map((kind) => [kind, to[kind]]));
  return (
    <RowForm
      save={row}
      onPropose={() => row.propose(draft, readBack(PING_KINDS.map((kind) => ({ label: PING_WORDS[kind], before: words(choices[kind]), after: words(draft[kind]) }))))}
      onConfirm={() => void row.confirm((src, to, from) => save({ pings: changed(to, from) })(src))}
    >
      {PING_KINDS.map((kind) => (
        <label key={kind} className="row">
          <input id={fieldDomId("pings", kind)} type="checkbox" checked={draft[kind]} onChange={(event) => setDraft({ ...draft, [kind]: event.target.checked })} />
          {PING_WORDS[kind]}
        </label>
      ))}
      <p className="t-small">Everything else waits here in the app. An agent that asks permission and hears nothing for a while is told no, and works around it.</p>
      <Confirm save={row} label="Save" />
    </RowForm>
  );
}

function StartsRow({ enabled, onSaved }: { enabled: boolean; onSaved: Saved }) {
  const [draft, setDraft] = useState(enabled);
  const row = useRowSave(enabled, onSaved);
  return (
    <RowForm
      save={row}
      onPropose={() => row.propose(draft, readBack([{ label: "Agents' steps", before: startWords(enabled), after: startWords(draft) }]))}
      onConfirm={() => void row.confirm((src, startSteps) => save({ startSteps })(src))}
    >
      <label className="row">
        <input id={fieldDomId("starts", "switch")} type="checkbox" checked={draft} onChange={(event) => setDraft(event.target.checked)} />
        Start agents' steps without my press
      </label>
      <p className="t-small">Deploys, anything that goes live, and steps that give an agent extra permissions always wait for you.</p>
      <Confirm save={row} label="Save" />
    </RowForm>
  );
}

function TriageRow({ enabled, onSaved }: { enabled: boolean; onSaved: Saved }) {
  const [draft, setDraft] = useState(enabled);
  const row = useRowSave(enabled, onSaved);
  const words = (value: boolean) => value ? "On" : "Off";
  return (
    <RowForm
      save={row}
      onPropose={() => row.propose(draft, readBack([{ label: "Triage", before: words(enabled), after: words(draft) }]))}
      onConfirm={() => void row.confirm((src, triage) => save({ triage })(src))}
    >
      <label className="row">
        <input id={fieldDomId("triage", "switch")} type="checkbox" checked={draft} onChange={(event) => setDraft(event.target.checked)} />
        Prioritize open work by importance
      </label>
      <Confirm save={row} label="Save" />
    </RowForm>
  );
}

function DigestRow({ settings, onSaved }: { settings: PortfolioSettings; onSaved: Saved }) {
  const before = { minutes: settings.digestEveryMinutes, quiet: settings.quietNights };
  const [draft, setDraft] = useState(before);
  const row = useRowSave(before, onSaved);
  const on = (quiet: boolean | undefined) => (quiet ? "on" : "off");
  // Only what changed travels, so a save or its Undo never rewrites the other choice.
  const write = (src: OperatorSource, value: typeof before, from: typeof before) =>
    save({
      ...(value.minutes !== from.minutes ? { digestEveryMinutes: value.minutes } : {}),
      ...(value.quiet !== from.quiet ? { quietNights: value.quiet } : {})
    })(src);
  const choices: number[] = DIGEST_CHOICES.includes(before.minutes as (typeof DIGEST_CHOICES)[number]) ? [...DIGEST_CHOICES] : [...DIGEST_CHOICES, before.minutes].sort((a, b) => a - b);
  return (
    <RowForm
      save={row}
      onPropose={() =>
        row.propose(
          draft,
          readBack([
            { label: "Ping at most", before: digestWords(before.minutes), after: digestWords(draft.minutes) },
            { label: "Quiet at night", before: on(before.quiet), after: on(draft.quiet) }
          ])
        )
      }
      onConfirm={() => void row.confirm(write)}
    >
      <fieldset id={fieldDomId("digest", "window")} className="stack settings-choices" tabIndex={-1}>
        <legend className="t-label">New cards wait for one ping per window</legend>
        {choices
          .filter((m) => m <= DIGEST_MAX_MINUTES)
          .map((m) => (
            <label key={m} className="row">
              <input type="radio" name="digest" checked={draft.minutes === m} onChange={() => setDraft((d) => ({ ...d, minutes: m }))} /> {digestWords(m)}
            </label>
          ))}
      </fieldset>
      {settings.quietNights !== undefined && (
        <label className="row">
          <input type="checkbox" checked={draft.quiet === true} onChange={(e) => setDraft((d) => ({ ...d, quiet: e.target.checked }))} /> Hold pings from 10 PM to 7 AM, unless Arcadia's setup breaks
        </label>
      )}
      <p className="t-small">Cards still wait in the app at once; this limits only how often your phone is pinged.</p>
      <Confirm save={row} label="Save" />
    </RowForm>
  );
}

function AppLinkRow({ settings, onSaved }: { settings: PortfolioSettings; onSaved: Saved }) {
  const before = settings.appUrl ?? "";
  const [url, setUrl] = useState(before);
  const row = useRowSave(before, onSaved);
  const write = (src: OperatorSource, value: string) => save({ appUrl: value.trim() || null })(src);
  return (
    <RowForm save={row} onPropose={() => row.propose(url.trim(), readBack([{ label: "App address", before, after: url.trim() }]))} onConfirm={() => void row.confirm(write)}>
      <label className="stack">
        <span className="t-label">The address pings link to</span>
        <input id={fieldDomId("app-link", "url")} className="field" value={url} type="url" spellCheck={false} autoCapitalize="off" placeholder="http://arcadia.local:5173" onChange={(e) => setUrl(e.target.value)} />
      </label>
      {settings.appUrl && (
        <a className="ref t-small" href={settings.appUrl} target="_blank" rel="noreferrer">
          Open it to check it loads <span aria-hidden="true">›</span>
        </a>
      )}
      <Confirm save={row} label="Save" />
    </RowForm>
  );
}
