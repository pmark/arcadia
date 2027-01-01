/**
 * The PR flow in the app: a floating button that appears whenever pull
 * requests wait on the operator, and the sheet it opens, where one tap merges.
 *
 * Modelled on the Mission Control site's floating "What's possible" pill: one
 * pill pinned to the bottom corner, arriving once a moment after the page
 * settles, folding to a round button while the operator scrolls down and
 * opening again on the way up or at rest. Where it departs (DESIGN.md): it is
 * shown only while something really waits on the operator, its mark is the
 * amber `attention` triangle (needs you), and its pulse is the one arrival
 * pulse, replayed only when the count grows or the wait climbs a rung. From
 * the third rung (4 hours) its edge turns amber and the page title carries
 * the count, so a forgotten tab says so too.
 *
 * `#/merge` (the Discord ping's link) opens the sheet over wherever you are.
 */
import { useEffect, useRef, useState } from "react";
import { STAGE_WORD, formatWait, mergeAllWords, nextStep, type FlowPr, type FlowStage, type PrActInput, type PrFlowView, type PrMove } from "../contract/prFlow.ts";
import type { Portfolio, Status } from "../contract/operator.ts";
import { usePrFlow } from "../client/prFlow.ts";
import { useBump } from "../client/data.tsx";
import { ExtLink } from "./ExtLink.tsx";
import { Insignia } from "./Insignia.tsx";
import { LaunchList } from "./LaunchList.tsx";
import { StatusGlyph } from "./StatusGlyph.tsx";
import { useSheetFocus } from "./useSheetFocus.ts";

export const MERGE_HASH = "#/merge";

/** `button={false}`: only the sheet, for a screen that says itself that something waits (views/One.tsx). */
export function MergeDock({ button = true, onSheet, onMerge, projects = [] }: { /** Whose changes the short list names, where a merge is a launch. */ projects?: Portfolio["projects"]; /** What a press merges, where the screen shows each merge itself (views/World.tsx): the sheet then gets out of the way. */ onMerge?: (prs: FlowPr[]) => void; button?: boolean; /** The sheet opened or closed. */ onSheet?: (open: boolean) => void } = {}) {
  const { view, act } = usePrFlow();
  const [open, setOpen] = useState(() => window.location.hash === MERGE_HASH);
  /** The full list, where the short one came first. */
  const [full, setFull] = useState(false);
  const showing = open && view.on;
  useEffect(() => onSheet?.(showing), [onSheet, showing]);
  useEffect(() => {
    const on = () => {
      if (window.location.hash === MERGE_HASH) setOpen(true);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const close = () => {
    setOpen(false);
    setFull(false);
    // Leave the merge link's place for the Focus Board, so Back doesn't reopen it.
    if (window.location.hash === MERGE_HASH) window.history.replaceState(null, "", "#/");
  };
  usePageTitle(view);
  if (!view.on) return null;
  return (
    <>
      {/* Kept mounted under the sheet, so closing it gives focus back to this same button. */}
      {button && view.prs.length > 0 && <MergeFab view={view} verb={onMerge ? "launch" : "merge"} hidden={open} onOpen={() => setOpen(true)} />}
      {open && (onMerge && !full ? (
        <LaunchList view={view} projects={projects} onLaunch={(prs) => { close(); onMerge(prs); }} onDetails={() => setFull(true)} onClose={close} />
      ) : (
        <MergeSheet view={view} act={act} onClose={close} onMerge={onMerge && ((prs) => { close(); onMerge(prs); })} />
      ))}
    </>
  );
}

/** "(3) arcadia" while pull requests wait on the operator for 4 hours or more. */
function usePageTitle(view: PrFlowView) {
  const count = view.on && view.waiting > 0 && view.rung >= 3 ? view.waiting : 0;
  useEffect(() => {
    if (!count) return;
    const prefix = `(${count}) `;
    // Prefix whatever the page's title is, and take only our prefix off again.
    document.title = prefix + document.title.replace(/^\(\d+\)\s+/, "");
    return () => {
      if (document.title.startsWith(prefix)) document.title = document.title.slice(prefix.length);
    };
  }, [count]);
}

function MergeFab({ view, verb, hidden, onOpen }: { view: PrFlowView; /** Where a merge is a rocket, it is called what it looks like. */ verb: "merge" | "launch"; hidden: boolean; onOpen: () => void }) {
  const [shown, setShown] = useState(false);
  const [folded, setFolded] = useState(false);
  const [pulse, setPulse] = useState(0);
  const last = useRef({ waiting: 0, rung: 0 });

  // Arrive once, after the page has settled.
  useEffect(() => {
    const t = window.setTimeout(() => setShown(true), 1200);
    return () => window.clearTimeout(t);
  }, []);

  // One arrival pulse, again only when more waits or the wait climbs a rung.
  useEffect(() => {
    if (view.waiting > last.current.waiting || view.rung > last.current.rung) setPulse((n) => n + 1);
    last.current = { waiting: view.waiting, rung: view.rung };
  }, [view.waiting, view.rung]);

  // Fold while scrolling down; open on the way back up or at rest.
  useEffect(() => {
    let lastY = window.scrollY;
    let rest = 0;
    const on = () => {
      const y = window.scrollY;
      if (Math.abs(y - lastY) < 8) return;
      setFolded(y > lastY && y > 240);
      lastY = y;
      window.clearTimeout(rest);
      rest = window.setTimeout(() => setFolded(false), 1600);
    };
    window.addEventListener("scroll", on, { passive: true });
    return () => {
      window.removeEventListener("scroll", on);
      window.clearTimeout(rest);
    };
  }, []);

  const quiet = view.waiting === 0;
  const ready = view.prs.filter((pr) => pr.stage === "ready" && pr.owner === "operator").length;
  // What is ready is what the button is about; anything left too long is in the list under it.
  const words = quiet
    ? `${view.prs.length} open pull request${view.prs.length === 1 ? "" : "s"}`
    : ready ? `${ready} to ${verb}` : view.prs.every((pr) => pr.owner !== "operator" || pr.move === "archive") ? `${view.waiting} to archive` : `${view.waiting} stuck`;
  const wait = view.rung >= 2 ? formatWait(view.oldestMinutes) : null;
  // Lead with the words on the button, so a voice user can say what they see (WCAG 2.5.3).
  const label = quiet
    ? `${words}, none waiting on you. Open to see where each one is.`
    : `${words}${wait ? ` ${wait}` : ""}: ${view.waiting} pull request${view.waiting === 1 ? "" : "s"} waiting on you${wait ? `, the oldest for ${spokenWait(view.oldestMinutes)}` : ""}. Open to ${verb}.`;
  return (
    <button
      type="button"
      className="merge-fab"
      data-shown={shown ? "" : undefined}
      data-folded={folded ? "" : undefined}
      data-loud={!quiet && view.rung >= 3 ? "" : undefined}
      data-quiet={quiet ? "" : undefined}
      onClick={onOpen}
      aria-label={label}
      title={label}
      inert={!shown}
      hidden={hidden}
    >
      <span key={pulse} className="merge-fab-mark">
        {quiet ? (
          <StatusGlyph status={view.prs.some((pr) => pr.stage !== "draft") ? "working" : "idle"} size="md" label="moving" />
        ) : (
          <StatusGlyph status="attention" size="lg" label="needs you" />
        )}
      </span>
      <span className="merge-fab-label" aria-hidden="true">
        {words}
      </span>
      {!quiet && wait && " "}
      {!quiet && wait && (
        <span className="merge-fab-wait t-label" aria-hidden="true">
          {wait}
        </span>
      )}
    </button>
  );
}

function spokenWait(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} hours`;
  return `${Math.floor(minutes / (24 * 60))} days`;
}

const STAGE_STATUS: Record<FlowStage, Status> = {
  ready: "attention",
  stale: "attention",
  "needs-fix": "blocked",
  "needs-review": "waiting",
  reviewing: "working",
  checking: "working",
  draft: "idle"
};

function statusOf(pr: FlowPr): Status {
  if (pr.owner === "arcadia") return "working";
  if (pr.stage === "needs-fix") return pr.fixing ? "working" : pr.checks === "failing" || pr.review.state === "blocking" ? "failed" : "blocked";
  return STAGE_STATUS[pr.stage];
}

type Act = (input: PrActInput) => Promise<{ ok: boolean; line: string }>;

function MergeSheet({ view, act, onClose, onMerge }: { view: PrFlowView; act: Act; onClose: () => void; onMerge?: (prs: FlowPr[]) => void }) {
  const verb = onMerge ? "Launch" : "Merge";
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const bump = useBump();
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; line: string } | null>(null);
  // Merge all is several merges that can't be undone here: the first tap arms it, the second merges.
  // Where each merge is shown as it goes (`onMerge`), the operator asked for one press.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), 6000);
    return () => window.clearTimeout(t);
  }, [armed]);
  useSheetFocus(ref, "merge");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeRef.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const press = async (key: string, input: PrActInput) => {
    setBusy(key);
    setSaid(null);
    try {
      setSaid(await act(input));
      bump();
    } catch (error) {
      setSaid({ ok: false, line: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(null);
    }
  };
  const mergeAll = async (prs: FlowPr[]) => {
    if (onMerge) return onMerge(prs);
    setBusy("all");
    setSaid(null);
    const lines: string[] = [];
    let ok = true;
    for (const pr of prs) {
      try {
        const r = await act({ move: "merge", repo: pr.repo, number: pr.number, headSha: pr.headSha });
        lines.push(r.line);
        ok &&= r.ok;
      } catch (error) {
        ok = false;
        lines.push(error instanceof Error ? error.message : String(error));
      }
    }
    setSaid({ ok, line: lines.join(" ") });
    bump();
    setBusy(null);
  };

  const yours = view.prs.filter((pr) => pr.owner === "operator");
  const ready = yours.filter((pr) => pr.stage === "ready");
  const moving = view.prs.filter((pr) => pr.owner !== "operator" && pr.stage !== "draft");
  const quiet = view.prs.filter((pr) => pr.stage === "draft" && pr.move === "ready");
  const drafts = view.prs.filter((pr) => pr.stage === "draft" && pr.move !== "ready");
  const headline =
    view.waiting === 0
      ? view.prs.length === 0
        ? "No open pull requests."
        : "Nothing waits on you. Everything open is moving."
      : `${view.waiting} wait${view.waiting === 1 ? "s" : ""} on you${view.oldestMinutes >= 15 ? `, the oldest for ${spokenWait(view.oldestMinutes)}` : ""}.`;

  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <div className="sheet stack-group merge-sheet" role="dialog" aria-modal="true" aria-labelledby="merge-sheet-title" tabIndex={-1} ref={ref}>
        <div className="spread">
          <span className="t-label">pull requests</span>
          <button type="button" className="btn btn-quiet" onClick={onClose} aria-label="Close">
            <svg className="glyph sz-md" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3.5 3.5 L12.5 12.5 M12.5 3.5 L3.5 12.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <h2 id="merge-sheet-title" className="t-title">
          {view.waiting > 0 ? <span className="t-accent">{verb}</span> : "Pull requests"}
        </h2>
        <p className="t-body" style={{ margin: 0 }}>
          {headline}
        </p>
        <p className="t-small" style={{ margin: 0 }}>
          {onMerge
            ? "Launch merges a change for good: its rocket lifts off when GitHub says it's in."
            : view.autoMerge
            ? "Arcadia merges each pull request once it is reviewed, green and merges cleanly. Only consequential ones wait for your Merge."
            : "Arcadia never merges on its own. It reviews, fixes and checks, then every pull request waits for your Merge."}
        </p>
        {said && (
          <p className="t-small merge-said" role={said.ok ? "status" : "alert"} data-ok={said.ok ? "" : undefined}>
            {said.line}
          </p>
        )}

        {yours.length > 0 && (
          <section className="stack" aria-labelledby="merge-yours">
            <h3 id="merge-yours" className="t-label" style={{ margin: 0 }}>
              Needs you
            </h3>
            {ready.length > 1 && (
              <button
                type="button"
                className="btn btn-primary btn-large"
                disabled={busy !== null}
                onClick={() => {
                  if (!onMerge && !armed) return setArmed(true);
                  setArmed(false);
                  void mergeAll(ready);
                }}
              >
                {busy === "all" ? "Merging…" : mergeAllWords(ready.length, armed, verb)}
              </button>
            )}
            <ul className="merge-list">
              {yours.map((pr) => (
                <PrRow key={`${pr.repo}#${pr.number}`} pr={pr} autoMerge={view.autoMerge} canFix={view.canFix}>
                  {pr.stage === "ready" ? (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy !== null}
                      onClick={() => (onMerge ? onMerge([pr]) : void press(`${pr.repo}#${pr.number}`, { move: "merge", repo: pr.repo, number: pr.number, headSha: pr.headSha }))}
                      aria-label={`${verb} #${pr.number}, ${pr.title}`}
                    >
                      {busy === `${pr.repo}#${pr.number}` ? "Merging…" : verb}
                    </button>
                  ) : (
                    <StaleMoves pr={pr} canFix={view.canFix} busy={busy !== null} onPress={(move) => void press(`${pr.repo}#${pr.number}`, { move, repo: pr.repo, number: pr.number, headSha: pr.headSha })} />
                  )}
                </PrRow>
              ))}
            </ul>
            <p className="t-small" style={{ margin: 0 }}>
              {verb} goes through GitHub's own rules at the reviewed head and can't be undone here. Archive closes a change and keeps its branch, so it can be reopened on GitHub.
            </p>
          </section>
        )}

        {moving.length > 0 && (
          <section className="stack" aria-labelledby="merge-moving">
            <h3 id="merge-moving" className="t-label" style={{ margin: 0 }}>
              {view.autoMerge ? "Moving, Arcadia merges" : "Moving, then your Merge"}
            </h3>
            <ul className="merge-list">
              {moving.map((pr) => (
                <PrRow key={`${pr.repo}#${pr.number}`} pr={pr} autoMerge={view.autoMerge} canFix={view.canFix}>
                  {pr.move === "fix" && view.canFix ? (
                    <button
                      type="button"
                      className="btn"
                      disabled={busy !== null}
                      onClick={() => void press(`${pr.repo}#${pr.number}`, { move: "fix", repo: pr.repo, number: pr.number, headSha: pr.headSha })}
                      aria-label={`Send Ellis to fix #${pr.number}`}
                    >
                      <Insignia persona="ellis" size="md" />
                      {busy === `${pr.repo}#${pr.number}` ? "Starting…" : "Fix"}
                    </button>
                  ) : pr.move === "review" ? (
                    <button
                      type="button"
                      className="btn"
                      disabled={busy !== null}
                      onClick={() => void press(`${pr.repo}#${pr.number}`, { move: "review", repo: pr.repo, number: pr.number, headSha: pr.headSha })}
                      aria-label={`Start an independent review of #${pr.number}`}
                    >
                      <Insignia persona="sage" size="md" />
                      {busy === `${pr.repo}#${pr.number}` ? "Starting…" : "Review"}
                    </button>
                  ) : pr.owner === "ellis" || pr.owner === "sage" ? (
                    <Insignia persona={pr.owner} size="lg" />
                  ) : null}
                </PrRow>
              ))}
            </ul>
          </section>
        )}

        {quiet.length > 0 && (
          <section className="stack" aria-labelledby="merge-quiet">
            <h3 id="merge-quiet" className="t-label" style={{ margin: 0 }}>
              Quiet drafts, whenever you like
            </h3>
            <ul className="merge-list">
              {quiet.map((pr) => (
                <PrRow key={`${pr.repo}#${pr.number}`} pr={pr} autoMerge={view.autoMerge} canFix={view.canFix}>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy !== null}
                    onClick={() => void press(`${pr.repo}#${pr.number}`, { move: "ready", repo: pr.repo, number: pr.number, headSha: pr.headSha })}
                    aria-label={`Get it moving: #${pr.number}, ${pr.title}`}
                  >
                    Get it moving
                  </button>
                </PrRow>
              ))}
            </ul>
          </section>
        )}

        {drafts.length > 0 && (
          <details className="stand">
            <summary className="t-small">
              {drafts.length} draft{drafts.length === 1 ? "" : "s"}
            </summary>
            <ul className="merge-list">
              {drafts.map((pr) => (
                <PrRow key={`${pr.repo}#${pr.number}`} pr={pr} autoMerge={view.autoMerge} canFix={view.canFix} />
              ))}
            </ul>
          </details>
        )}

        <div className="spread">
          <span className="t-small" role="status">
            {view.sweptAt ? `Read from GitHub ${ago(view.sweptAt)}.` : "Reading GitHub…"}
          </span>
          <button type="button" className="btn btn-quiet" disabled={busy !== null} onClick={() => void press("sweep", { move: "sweep" })}>
            {busy === "sweep" ? "Reading…" : "Read again"}
          </button>
        </div>
        {view.problems.length > 0 && (
          <ul className="t-small">
            {view.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

/** An old pull request's buttons. Archive is the one to press only when nothing would be lost; otherwise what gets it moving is. */
function StaleMoves({ pr, canFix, busy, onPress }: { pr: FlowPr; canFix: boolean; busy: boolean; onPress: (move: PrMove) => void }) {
  const go = pr.move === "ready" ? "Get it moving" : pr.move === "fix" && canFix ? "Fix" : pr.move === "review" ? "Review" : null;
  const safe = !!pr.archive?.safe;
  return (
    <div className="stack merge-stale">
      {!safe && go && (
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onPress(pr.move as PrMove)} aria-label={`${go}: #${pr.number}, ${pr.title}`}>
          {go}
        </button>
      )}
      <button type="button" className={safe ? "btn btn-primary" : "btn btn-quiet"} disabled={busy} onClick={() => onPress("archive")} aria-label={`${safe ? "Archive" : "Archive anyway"} #${pr.number}, ${pr.title}: close it and keep its branch`}>
        {safe ? "Archive" : "Archive anyway"}
      </button>
    </div>
  );
}

function PrRow({ pr, autoMerge, canFix, children }: { pr: FlowPr; autoMerge?: boolean; canFix?: boolean; children?: React.ReactNode }) {
  const status = statusOf(pr);
  const word = pr.fixing ? "being fixed" : pr.owner === "arcadia" && pr.stage === "ready" ? "Arcadia merges it" : pr.waitsFor && pr.stage === "checking" && pr.owner === "arcadia" ? "waiting for another to merge" : pr.owner === "arcadia" && pr.move === "wait" ? "branch updated, waiting for review" : STAGE_WORD[pr.stage];
  return (
    <li className="merge-row" data-stage={pr.stage} data-owner={pr.owner}>
      <StatusGlyph status={status} size="lg" label={word} />
      <div className="stack grow" style={{ gap: 0, minWidth: 0 }}>
        <span className="merge-title">{pr.title}</span>
        <span className="t-small">
          {pr.repo.split("/")[1]} <ExtLink url={pr.url} /> at <code title={pr.headSha}>{pr.headSha.slice(0, 7)}</code> · {pr.why}
          {pr.waitingMinutes >= 15 && pr.owner === "operator" ? ` Waiting ${formatWait(pr.waitingMinutes)}.` : ""}
        </span>
        <span className="t-small merge-next">{nextStep(pr, autoMerge, canFix ?? true)}</span>
      </div>
      {children}
    </li>
  );
}

function ago(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return minutes < 1 ? "just now" : `${formatWait(minutes)} ago`;
}
