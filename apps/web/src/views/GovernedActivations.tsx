import { useEffect, useRef, useState } from "react";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { Clamp } from "../components/Clamp.tsx";
import { StatusGlyph } from "../components/StatusGlyph.tsx";
import { ACTIVATIONS_PATH, type ActivationCard, type ActivationsView } from "../contract/governedActivation.ts";
const route = OPERATOR_API_PREFIX + ACTIVATIONS_PATH;
/** Set-aside approvals are remembered by descriptor digest: a changed descriptor comes back on its own. */
const ASIDE_KEY = "arcadia.activations.aside";
function readAside(): string[] {
 try { const v = JSON.parse(window.localStorage.getItem(ASIDE_KEY) ?? "[]") as unknown; return Array.isArray(v) ? v.filter((d): d is string => typeof d === "string") : []; }
 catch { return []; }
}
function writeAside(digests: string[]) { try { window.localStorage.setItem(ASIDE_KEY, JSON.stringify(digests)); } catch { /* private mode: set aside for this visit only */ } }
/** An approval that has succeeded asks nothing more: it shrinks to one "went through" line until the operator says Got it. */
const settled = (item: ActivationCard) => item.receipt?.status === "succeeded";
/** A run still in progress; a stale one (its process is gone) can be approved again. */
const inFlight = (item: ActivationCard) => item.receipt?.status === "running" && !item.receipt.stale;
/** How often Focus reads the cards again, so one settled elsewhere doesn't linger. */
const REREAD_MS = 60_000;
export function GovernedActivations() {
 const fixtures = new URLSearchParams(window.location.search).get("source") === "fixtures";
 const [view, setView] = useState<ActivationsView | null>(null);
 const [error, setError] = useState("");
 const [busy, setBusy] = useState(false);
 const [aside, setAside] = useState<string[]>(readAside);
 /** Each read takes a number; only the newest read may set the view, so a slow poll can't undo an approval's receipt. */
 const latest = useRef(0);
 const approving = useRef(false);
 /** Reads the list. `loud` reports a failed read: only after an approval, when a silent failure would leave a stale card. */
 async function read(loud = false) {
  const mine = ++latest.current;
  try {
   const response = await fetch(route);
   if (mine !== latest.current) return;
   if (response.status === 404 || response.status === 503) { setView(null); return; }
   if (!response.ok) throw new Error("Governed approvals could not be read");
   const next = await response.json() as ActivationsView;
   if (mine === latest.current) setView(next);
  } catch {
   if (mine !== latest.current) return;
   /* Optional facility: an older or offline host leaves Focus usable. */
   if (loud) setError("Approval recorded, but the list couldn't be read again. Reload Focus to see its receipt.");
  }
 }
 useEffect(() => {
  if (fixtures) return;
  void read();
  const timer = window.setInterval(() => { if (document.visibilityState !== "hidden" && !approving.current) void read(); }, REREAD_MS);
  return () => window.clearInterval(timer);
 }, [fixtures]);
 async function approve(id: string, digest: string) {
  setBusy(true); setError(""); approving.current = true;
  // A poll already in flight must not land after the approval's answer.
  latest.current += 1;
  let approved = false;
  try {
   const response = await fetch(route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, digest }) });
   const result = await response.json() as ActivationCard & { message?: string };
   if (!response.ok) throw new Error(result.message || "Approval refused");
   approved = true;
   // The host answers with the card as it now stands; use it at once so a failed re-read can't leave the old card enabled.
   setView((v) => v && { ...v, items: v.items.map((item) => item.id === id ? { ...item, receipt: result.receipt ?? item.receipt } : item) });
  } catch (e) { setError(String(e)); }
  finally { await read(approved); approving.current = false; setBusy(false); }
 }
 /** Every change re-reads storage, so another tab's set-asides and several restores in one press all survive. */
 function changeAside(change: (current: string[]) => string[]) {
  const next = change(readAside());
  setAside(next); writeAside(next);
 }
 const setItemAside = (digest: string, on: boolean) => changeAside((current) => on ? [...new Set([...current, digest])] : current.filter((d) => d !== digest));
 const showAll = (digests: string[]) => changeAside((current) => current.filter((d) => !digests.includes(d)));
 if (fixtures) return null;
 const open = (view?.items ?? []).filter((item) => !settled(item));
 const shown = open.filter((item) => !aside.includes(item.digest));
 const hidden = open.filter((item) => aside.includes(item.digest));
 const done = (view?.items ?? []).filter((item) => settled(item) && !aside.includes(item.digest));
 const problems = view?.problems ?? [];
 if (!shown.length && !hidden.length && !done.length && !problems.length && !error) return null;
 const notes = <>
  {/* One compact row each, on a surface (text never sits on the bare sky): the glyph, two lines at most with More, and Got it. */}
  {done.map((item) => <div className="activation-done" role="status" key={item.id}>
   <StatusGlyph status="done" size="md" still />
   <Clamp lines={2} className="grow t-small"><p>Approved: {item.title}. {item.receipt?.next}</p></Clamp>
   <button className="btn btn-quiet" onClick={() => setItemAside(item.digest, true)}>Got it</button>
  </div>)}
  {problems.map((p) => <p className="t-small" role="status" key={p.id}>A Plan approval ({p.id}) can't be shown: {p.message}</p>)}
 </>;
 if (!shown.length && !error) {
  return <div className="panel stack activation-notes" aria-label="Plan approvals">
   {notes}
   {hidden.length > 0 && <p className="t-small">
    {hidden.length === 1 ? "1 Plan approval set aside." : `${hidden.length} Plan approvals set aside.`}{" "}
    <button className="btn btn-quiet" onClick={() => showAll(hidden.map((item) => item.digest))}>Show</button>
   </p>}
  </div>;
 }
 return <section className="panel stack" aria-label="Existing Plan approvals">
  <h2>Plan approval</h2>{error && <p role="alert">{error}</p>}
  {shown.map((item) => {
   const off = !view?.canApprove;
   return <article className="stack" key={item.id}>
    <h3>{item.title}</h3><p>{item.effect}</p>
    {off && view?.unavailable && <p role="status">{view.unavailable}</p>}
    {item.receipt?.stale ? <p role="status">The last approval run stopped before it finished. You can approve again.</p>
     : item.receipt && <p role="status">{item.receipt.reason}: {item.receipt.message} {item.receipt.next}</p>}
    <details>
     <summary>Read the full approval</summary>
     <dl><dt>Project / Plan</dt><dd>{item.project} / {item.plan}</dd><dt>Reviewed revision</dt><dd>{item.revision}</dd><dt>First Action</dt><dd>{item.action}</dd><dt>Model / effort</dt><dd>{item.model} / {item.effort}</dd><dt>Descriptor digest</dt><dd>{item.digest}</dd></dl>
     <p>Ordered Actions at the top; other Projects keep their order:</p><ol>{item.actions.map((action) => <li key={action}>{action}</li>)}</ol>
     <ul>{item.does.map((text) => <li key={text}>{text}</li>)}</ul>
     <p>Approval activates this existing draft locally and records a settlement commit for review. It creates no Loop Plan or tasks and starts no Session. Push, merge and production retain separate approval.</p>
     <ul>{item.never.map((text) => <li key={text}>{text}</li>)}</ul>
    </details>
    <div className="row">
     <button className="btn" disabled={busy || off || inFlight(item)} onClick={() => void approve(item.id, item.digest)}>{busy ? "Recording approval…" : "Approve existing Plan for local review"}</button>
     <button className="btn btn-quiet" onClick={() => setItemAside(item.digest, true)}>Not now</button>
    </div>
   </article>;
  })}
  {notes}
  {hidden.length > 0 && <p className="t-small">{hidden.length} more set aside. <button className="btn btn-quiet" onClick={() => showAll(hidden.map((item) => item.digest))}>Show</button></p>}
 </section>;
}
