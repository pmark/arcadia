/**
 * Where it runs (docs/design/library/where-it-runs.md): a project's links to
 * its live site or app, previews, dev servers and tools, at the top of its
 * Library and as a row of its Settings. One link looks the same in both: a
 * kind glyph, the operator's name for it and its host. Tapping opens it in a
 * new tab; a loopback address says "Opens on the Mac" when the app is open on
 * another device, instead of opening a page that can't load.
 *
 * The operator's links are saved in the project's settings (`links`) through
 * updateSettings, with the same read-back and Yes as every Settings row.
 * Links Arcadia found itself (`found`) are shown, never stored, and can't be removed.
 */
import { useState } from "react";
import type { OperatorSource } from "../contract/operator.ts";
import {
  LINKS_MAX,
  PLACE_KIND_WORD,
  PLACE_KINDS,
  PLACE_NAME_MAX,
  allLinks,
  detectionStatus,
  guessKind,
  unverified,
  hostOf,
  isLoopbackHost,
  macOnly,
  placeLabel,
  placeUrl,
  withScheme,
  type FoundLink,
  type PlaceKind,
  type PlaceLink
} from "../contract/places.ts";
import { launcherFor, runDevOpen, type DevLauncherInfo, type DevServiceState } from "../contract/devServices.ts";
import { safeHref } from "../design/links.ts";
import { useSource, useWrite } from "../client/data.tsx";
import { Confirm, RowForm, useRowSave, type Saved } from "../views/Settings.tsx";
import { fieldDomId, settingsHref } from "../design/settingsRows.ts";
import type { FullProject } from "../views/Project.tsx";
import { coordinatorName } from "../contract/personaNames.ts";

/** A list longer than this folds to its first rows and "Show all". */
export const PLACES_SHOWN = 4;

/** Whether the app is open on another device than the Mac that runs it (a loopback link can't load there). */
export function openedAway(): boolean {
  return typeof window === "undefined" ? false : !isLoopbackHost(window.location.hostname);
}

const isFound = (link: PlaceLink | FoundLink): link is FoundLink => (link as FoundLink).found === true;

/** The section at the top of a project's Library. */
export function PlacesSection({ project }: { project: FullProject }) {
  const [editing, setEditing] = useState(false);
  const [all, setAll] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const source = useSource();
  const startable = typeof source.openDevService === "function" && typeof source.devServiceStatus === "function";
  const launchers = startable ? (project.launchers ?? []) : [];
  const links = withLaunchers(allLinks(project.settings.links, project.found), launchers);
  const shown = all ? links : links.slice(0, PLACES_SHOWN);
  const away = openedAway();
  return (
    <section className="places stack-group" aria-labelledby="places-title">
      <div className="spread">
        <h2 id="places-title" className="t-heading library-title">
          Where it runs
        </h2>
        <span className="row-tight">
          <DetectButton project={project} />
          <button type="button" className="btn btn-quiet" aria-expanded={editing} onClick={() => setEditing((e) => !e)}>
            {editing ? "Done" : links.length ? "Edit" : "Add a link"}
          </button>
        </span>
      </div>
      <DetectionLine project={project} />
      {saved && !editing && (
        <p className="t-small" role="status">
          Saved. {saved}
        </p>
      )}
      {editing ? (
        <PlacesEditor
          project={project}
          onSaved={(words) => {
            setSaved(words);
          }}
        />
      ) : links.length === 0 ? (
        <p className="t-small library-empty">No addresses yet. Tell {coordinatorName()} where this project runs, or add a link.</p>
      ) : (
        <>
          <ul className="library-list" aria-label="Links">
            {shown.map((link) => {
              const launcher = launcherFor(link, launchers);
              return (
                <li key={link.url}>
                  {launcher ? <DevStartRow slug={project.slug} link={link} launcher={launcher} /> : <PlaceRow link={link} away={away} startUnset={startable && !!link.launch} />}
                </li>
              );
            })}
          </ul>
          {links.length > PLACES_SHOWN && (
            <button type="button" className="btn btn-quiet places-more" aria-expanded={all} onClick={() => setAll((a) => !a)}>
              {all ? "Show fewer" : `Show all ${links.length}`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

/**
 * Detect services: a deliberate press that starts one worker to read the
 * repo and fill in each service's links. The loop's rails still decide; a
 * refusal shows its words. Absent where the host's loop can't detect.
 */
export function DetectButton({ project }: { project: FullProject }) {
  const source = useSource();
  const { run, busy, error } = useWrite();
  if (typeof source.detectServices !== "function") return null;
  const running = detectionStatus(project.tasks, project.settings.placesDetection).state === "running";
  return (
    <>
      <button type="button" className="btn btn-quiet" disabled={busy || running} aria-describedby="places-detect" onClick={() => void run((s) => s.detectServices!(project.slug))}>
        {busy ? "Starting…" : running ? "Detecting…" : "Detect services"}
      </button>
      {error && (
        <span className="t-small settings-problem" role="alert">
          {error.message}
        </span>
      )}
    </>
  );
}

/** The run's progress, or the last run's summary with what is missing, not verified or conflicting spelled out. */
export function DetectionLine({ project }: { project: FullProject }) {
  const status = detectionStatus(project.tasks, project.settings.placesDetection);
  if (status.state === "idle") return null;
  if (status.state !== "done")
    return (
      <p id="places-detect" className="t-small" role="status" data-detect={status.state}>
        {status.line}
      </p>
    );
  const { summary } = status;
  const lines = [
    ...(summary.unverified.length ? [`Not verified: ${summary.unverified.join(", ")}.`] : []),
    ...(summary.missing.length ? [`Missing: ${summary.missing.join(", ")}.`] : []),
    ...summary.conflicts.map((c) => `Conflict: ${c}`),
    ...summary.problems.map((p) => `Not used: ${p}`)
  ];
  return (
    <div id="places-detect" className="stack" role="status" data-detect="done">
      <p className="t-small">{status.line}</p>
      {lines.length > 0 && (
        <details>
          <summary className="t-small">What needs a look ({lines.length})</summary>
          <ul className="t-small">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/**
 * A development service the host can start: one tap shows Starting, the host
 * starts it (or finds it already running) and waits until it answers, then
 * the page opens at its stable Tailnet address. A failure says why, with Try
 * again where another press may help. The new tab is opened in the tap itself
 * (a phone blocks one opened later) and sent to the address once it is ready;
 * where the phone blocked it anyway, an Open link takes its place.
 */
export function DevStartRow({ slug, link, launcher }: { slug: string; link: PlaceLink | FoundLink; launcher: DevLauncherInfo }) {
  const source = useSource();
  const [state, setState] = useState<DevServiceState | null>(null);
  const [blocked, setBlocked] = useState(false);
  const host = hostOf(launcher.url);
  const tap = () => {
    if (state?.state === "starting") return;
    const tab = openPending(link.name);
    setBlocked(false);
    setState({ service: launcher.service, state: "starting", url: launcher.url, since: new Date().toISOString() });
    void runDevOpen(slug, launcher, { open: (s, n) => source.openDevService!(s, n), status: (s, n) => source.devServiceStatus!(s, n), onState: setState }).then((end) => {
      if (end.state !== "ready") return void tab?.close();
      if (tab) tab.location.replace(end.url);
      else setBlocked(true);
    });
  };
  const line =
    state?.state === "starting"
      ? `Starting ${launcher.service}…`
      : state?.state === "ready"
        ? state.relaunched
          ? `Started · ${host}`
          : `Running · ${host}`
        : state?.state === "failed"
          ? state.message
          : `${PLACE_KIND_WORD.dev} · ${host} · Starts if stopped`;
  return (
    <span className="stack" data-dev-start={state?.state ?? "idle"}>
      <button type="button" className="library-row place-row" onClick={tap} aria-busy={state?.state === "starting"} aria-label={`${link.name}, dev server, ${host}, starts it if it is stopped, then opens in a new tab.`} data-place="dev">
        <span className="output-tile" aria-hidden="true">
          <PlaceGlyph kind="dev" />
        </span>
        <span className="library-row-text" aria-hidden="true">
          <span className="output-name">{link.name}</span>
          <span className="t-small library-who">{line}</span>
        </span>
      </button>
      <span className="sr-only" role="status">
        {state ? line : ""}
      </span>
      {state?.state === "ready" && blocked && (
        <a className="btn btn-quiet" href={safeHref(state.url) ?? undefined} target="_blank" rel="noopener noreferrer">
          Open {host}
        </a>
      )}
      {state?.state === "failed" && state.retry && (
        <button type="button" className="btn btn-quiet" onClick={tap}>
          Try again
        </button>
      )}
    </span>
  );
}

/** A blank tab opened inside the tap, saying what it waits for; null where the phone blocks it. */
export function openPending(name: string): Window | null {
  let tab: Window | null;
  try {
    tab = window.open("", "_blank");
  } catch {
    return null;
  }
  if (!tab) return null;
  try {
    tab.opener = null;
    tab.document.title = `Starting ${name}`;
    tab.document.body.textContent = `Starting ${name}…`;
  } catch {
    // A tab we can't write to still goes to the address when it is ready.
  }
  return tab;
}

/** The links, plus a Development row for each service the host can start that no link names yet. */
export function withLaunchers(links: (PlaceLink | FoundLink)[], launchers: readonly DevLauncherInfo[]): (PlaceLink | FoundLink)[] {
  const covered = new Set(links.map((l) => launcherFor(l, launchers)?.service).filter(Boolean));
  const extra: PlaceLink[] = launchers
    .filter((l) => !covered.has(l.service) && !links.some((x) => x.url === l.url))
    .map((l) => ({ kind: "dev", name: `${l.service.charAt(0).toUpperCase()}${l.service.slice(1)} · Development`, url: l.url, service: l.service, env: "development" }));
  if (!extra.length) return links;
  const all = [...links, ...extra];
  return PLACE_KINDS.flatMap((kind) => all.filter((l) => l.kind === kind));
}

/** One link: glyph, name and host. A loopback link opened from another device says where it opens instead. */
export function PlaceRow({ link, away, startUnset = false }: { link: PlaceLink | FoundLink; away: boolean; /** A development link the repo says how to start, with no launcher on the host. */ startUnset?: boolean }) {
  const mac = macOnly(link.url);
  const to = safeHref(link.url);
  const body = (
    <>
      <span className="output-tile" aria-hidden="true">
        <PlaceGlyph kind={link.kind} />
      </span>
      <span className="library-row-text" aria-hidden="true">
        <span className="output-name">{link.name}</span>
        <span className="t-small library-who">
          {PLACE_KIND_WORD[link.kind]} · {hostOf(link.url)}
          {mac && away ? " · Opens on the Mac" : ""}
          {isFound(link) ? " · found by Arcadia" : ""}
          {unverified(link) ? " · Not verified" : ""}
          {startUnset ? " · Starting from here isn't set up" : ""}
        </span>
      </span>
    </>
  );
  if (!to || (mac && away))
    return (
      <span className="library-row place-row" role="group" aria-label={placeLabel(link, away)} data-place={link.kind}>
        {body}
      </span>
    );
  return (
    <a className="library-row place-row" href={to} target="_blank" rel="noopener noreferrer" aria-label={placeLabel(link, away)} data-place={link.kind}>
      {body}
    </a>
  );
}

/**
 * The list with Remove on each of the operator's links, and the Add form.
 * Each change reads back ("Add: Live · Number Trek site, numbertrek.com") and
 * waits for Yes; Undo puts the old list back. Used by the Library and Settings.
 */
export function PlacesEditor({ project, onSaved }: { project: FullProject; onSaved: Saved }) {
  const source = useSource();
  const before = project.settings.links ?? [];
  const save = useRowSave<PlaceLink[]>(before, onSaved);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<PlaceKind | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const guessed = url.trim() ? guessKind(withScheme(url)) : "live";
  const chosen = kind ?? guessed;
  const write = (s: OperatorSource, value: PlaceLink[]) => s.updateSettings!(project.slug, { links: value });
  const words = (l: PlaceLink) => `${PLACE_KIND_WORD[l.kind]} · ${l.name}, ${hostOf(l.url)}`;

  const proposeAdd = () => {
    setProblem(null);
    let address: string;
    try {
      address = placeUrl(withScheme(url));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
      return;
    }
    const tidy = name.replace(/\s+/g, " ").trim();
    if (!tidy) return setProblem("Give the link a name, like “Number Trek site”.");
    if (tidy.length > PLACE_NAME_MAX) return setProblem(`A link's name is at most ${PLACE_NAME_MAX} characters.`);
    const link: PlaceLink = { kind: chosen, name: tidy, url: address };
    const had = before.find((l) => l.url === address);
    if (!had && before.length >= LINKS_MAX) return setProblem(`A project keeps at most ${LINKS_MAX} links. Remove one first.`);
    const next = had ? before.map((l) => (l.url === address ? link : l)) : [...before, link];
    save.propose(next, [had ? `Change: ${words(had)} → ${words(link)}` : `Add: ${words(link)}`]);
  };
  const proposeRemove = (link: PlaceLink) => {
    setProblem(null);
    save.propose(
      before.filter((l) => l.url !== link.url),
      [`Remove: ${words(link)}`]
    );
  };

  if (typeof source.updateSettings !== "function") return <p className="t-small settings-problem">This host's loop can't save links yet; update the Arcadia checkout.</p>;
  const found = (project.found ?? []).filter((f) => !before.some((l) => l.url === f.url));
  return (
    <RowForm
      save={save}
      onPropose={proposeAdd}
      onConfirm={() =>
        void save.confirm(write).then((saved) => {
          // A refused save keeps what was typed, so it can be fixed and tried again.
          if (!saved) return;
          setUrl("");
          setName("");
          setKind(null);
        })
      }
    >
      {(before.length > 0 || found.length > 0) && (
        <ul className="library-list" aria-label="Links">
          {found.map((link) => (
            <li key={link.url} className="row place-edit">
              <span className="grow">
                <PlaceRow link={link} away={openedAway()} />
              </span>
            </li>
          ))}
          {before.map((link) => (
            <li key={link.url} className="row place-edit">
              <span className="grow">
                <PlaceRow link={link} away={openedAway()} />
              </span>
              <button type="button" className="btn btn-quiet" disabled={save.busy} onClick={() => proposeRemove(link)} aria-label={`Remove ${link.name}`}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <fieldset className="stack places-add">
        <legend className="t-label">Add a link</legend>
        <label className="stack">
          <span className="t-small">Address</span>
          <input id={fieldDomId("links", "address")} className="field" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="numbertrek.com or http://localhost:5173" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
        <label className="stack">
          <span className="t-small">Name</span>
          <input className="field" maxLength={PLACE_NAME_MAX} placeholder="Number Trek site" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="stack" role="radiogroup" aria-label="Kind">
          <span className="t-small" aria-hidden="true">
            Kind
          </span>
          <div className="row places-kinds">
            {PLACE_KINDS.map((k) => (
              <label key={k} className="row-tight places-kind">
                <input type="radio" name={`place-kind-${project.slug}`} checked={chosen === k} onChange={() => setKind(k)} />
                <PlaceGlyph kind={k} />
                {PLACE_KIND_WORD[k]}
              </label>
            ))}
          </div>
        </div>
      </fieldset>
      {problem && (
        <p className="t-small settings-problem" role="alert">
          {problem}
        </p>
      )}
      <Confirm save={save} label="Add the link" />
    </RowForm>
  );
}

/** The Settings row's closed line: how many links, or none. */
export function placesWords(project: FullProject): string {
  const own = project.settings.links ?? [];
  const found = (project.found ?? []).filter((f) => !own.some((l) => l.url === f.url)).length;
  const total = own.length + found;
  if (!total) return "No links yet";
  const names = allLinks(own, project.found)
    .slice(0, 2)
    .map((l) => l.name);
  return `${total} ${total === 1 ? "link" : "links"}: ${names.join(", ")}${total > 2 ? ", …" : ""}`;
}

export const placesSettingsHref = (slug: string) => settingsHref(slug, "links");

/** The four kind glyphs on the 16-unit grid, in ink: a globe (live), an eye (preview), a prompt (dev), a wrench (tool). */
export function PlaceGlyph({ kind }: { kind: PlaceKind }) {
  const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true" data-kind={kind}>
      {kind === "live" && (
        <>
          <circle cx="8" cy="8" r="6.25" {...line} />
          <path d="M1.75 8 H14.25 M8 1.75 Q4.5 8 8 14.25 M8 1.75 Q11.5 8 8 14.25" {...line} />
        </>
      )}
      {kind === "preview" && (
        <>
          <path d="M1.5 8 Q8 1.5 14.5 8 Q8 14.5 1.5 8 Z" {...line} />
          <circle cx="8" cy="8" r="2" {...line} />
        </>
      )}
      {kind === "dev" && (
        <>
          <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" {...line} />
          <path d="M4.5 6.5 L6.5 8 L4.5 9.5 M8 10 H11" {...line} />
        </>
      )}
      {kind === "tool" && <path d="M10.5 2 A3.25 3.25 0 0 0 9.5 7 L2.75 13.25 L4 14.5 L10.25 7.75 A3.25 3.25 0 0 0 14.5 5.5 L12.25 7 L10.25 5.75 L10.5 3.25 Z" {...line} />}
    </svg>
  );
}
