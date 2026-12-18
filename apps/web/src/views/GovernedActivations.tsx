import { useEffect, useState } from "react";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { ACTIVATIONS_PATH, type ActivationCard, type ActivationsView } from "../contract/governedActivation.ts";
const route = OPERATOR_API_PREFIX + ACTIVATIONS_PATH;
/** Set-aside approvals are remembered by descriptor digest: a changed descriptor comes back on its own. */
const ASIDE_KEY = "arcadia.activations.aside";
function readAside(): string[] {
 try { const v = JSON.parse(window.localStorage.getItem(ASIDE_KEY) ?? "[]") as unknown; return Array.isArray(v) ? v.filter((d): d is string => typeof d === "string") : []; }
 catch { return []; }
}
function writeAside(digests: string[]) { try { window.localStorage.setItem(ASIDE_KEY, JSON.stringify(digests)); } catch { /* private mode: set aside for this visit only */ } }
/** An approval that has succeeded has nothing left to ask; it leaves Focus. */
const settled = (item: ActivationCard) => item.receipt?.status === "succeeded";
export function GovernedActivations() {
 const fixtures = new URLSearchParams(window.location.search).get("source") === "fixtures";
 const [view, setView] = useState<ActivationsView | null>(null);
 const [error, setError] = useState("");
 const [busy, setBusy] = useState(false);
 const [aside, setAside] = useState<string[]>(readAside);
 async function read() {
  try {
   const response = await fetch(route);
   if (response.status === 404 || response.status === 503) { setView(null); return; }
   if (!response.ok) throw new Error("Governed approvals could not be read");
   setView(await response.json() as ActivationsView);
  } catch { /* Optional facility: an older or offline host leaves Focus usable. */ }
 }
 useEffect(() => { if (!fixtures) void read(); }, [fixtures]);
 async function approve(id: string, digest: string) {
  setBusy(true); setError("");
  try {
   const response = await fetch(route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, digest }) });
   const result = await response.json() as { message?: string };
   if (!response.ok) throw new Error(result.message || "Approval refused");
  } catch (e) { setError(String(e)); }
  finally { await read(); setBusy(false); }
 }
 function setItemAside(digest: string, on: boolean) {
  const next = on ? [...new Set([...aside, digest])] : aside.filter((d) => d !== digest);
  setAside(next); writeAside(next);
 }
 if (fixtures) return null;
 const open = (view?.items ?? []).filter((item) => !settled(item));
 const shown = open.filter((item) => !aside.includes(item.digest));
 const hidden = open.filter((item) => aside.includes(item.digest));
 if (!shown.length && !hidden.length && !error) return null;
 if (!shown.length && !error) {
  return <p className="t-small" aria-label="Plan approvals set aside">
   {hidden.length === 1 ? "1 Plan approval set aside." : `${hidden.length} Plan approvals set aside.`}{" "}
   <button className="btn btn-quiet" onClick={() => hidden.forEach((item) => setItemAside(item.digest, false))}>Show</button>
  </p>;
 }
 return <section className="panel stack" aria-label="Existing Plan approvals">
  <h2>Plan approval</h2>{error && <p role="alert">{error}</p>}
  {shown.map((item) => {
   const off = !view?.canApprove;
   return <article className="stack" key={item.id}>
    <h3>{item.title}</h3><p>{item.effect}</p>
    {off && view?.unavailable && <p role="status">{view.unavailable}</p>}
    {item.receipt && <p role="status">{item.receipt.reason}: {item.receipt.message} {item.receipt.next}</p>}
    <details>
     <summary>Read the full approval</summary>
     <dl><dt>Project / Plan</dt><dd>{item.project} / {item.plan}</dd><dt>Reviewed revision</dt><dd>{item.revision}</dd><dt>First Action</dt><dd>{item.action}</dd><dt>Model / effort</dt><dd>{item.model} / {item.effort}</dd><dt>Descriptor digest</dt><dd>{item.digest}</dd></dl>
     <p>Ordered Actions at the top; other Projects keep their order:</p><ol>{item.actions.map((action) => <li key={action}>{action}</li>)}</ol>
     <ul>{item.does.map((text) => <li key={text}>{text}</li>)}</ul>
     <p>Approval activates this existing draft locally and records a settlement commit for review. It creates no Loop Plan or tasks and starts no Session. Push, merge and production retain separate approval.</p>
     <ul>{item.never.map((text) => <li key={text}>{text}</li>)}</ul>
    </details>
    <div className="row">
     <button className="btn" disabled={busy || off || item.receipt?.status === "running"} onClick={() => void approve(item.id, item.digest)}>{busy ? "Recording approval…" : "Approve existing Plan for local review"}</button>
     <button className="btn btn-quiet" onClick={() => setItemAside(item.digest, true)}>Not now</button>
    </div>
   </article>;
  })}
  {hidden.length > 0 && <p className="t-small">{hidden.length} more set aside. <button className="btn btn-quiet" onClick={() => hidden.forEach((item) => setItemAside(item.digest, false))}>Show</button></p>}
 </section>;
}
