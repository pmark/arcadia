import { useEffect, useState } from "react";
import { OPERATOR_API_PREFIX } from "../contract/operator.ts";
import { ACTIVATIONS_PATH, type ActivationsView } from "../contract/governedActivation.ts";
const route = OPERATOR_API_PREFIX + ACTIVATIONS_PATH;
export function GovernedActivations() {
 const fixtures = new URLSearchParams(window.location.search).get("source") === "fixtures";
 const [view, setView] = useState<ActivationsView | null>(null);
 const [error, setError] = useState("");
 const [busy, setBusy] = useState(false);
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
 if (fixtures || (!view?.items.length && !error)) return null;
 return <section className="panel stack" aria-label="Existing Plan approvals">
  <h2>Existing Plan approvals</h2>{error && <p role="alert">{error}</p>}
  {view?.unavailable && <p role="status">{view.unavailable}</p>}
  {view?.items.map((item) => <article className="stack" key={item.id}>
   <h3>{item.title}</h3><p>{item.effect}</p>
   <dl><dt>Project / Plan</dt><dd>{item.project} / {item.plan}</dd><dt>Reviewed revision</dt><dd>{item.revision}</dd><dt>First Action</dt><dd>{item.action}</dd><dt>Model / effort</dt><dd>{item.model} / {item.effort}</dd><dt>Descriptor digest</dt><dd>{item.digest}</dd></dl>
   <p>Ordered Actions at the top; other Projects keep their order:</p><ol>{item.actions.map((action) => <li key={action}>{action}</li>)}</ol>
   <ul>{item.does.map((text) => <li key={text}>{text}</li>)}</ul>
   <p>Approval activates this existing draft locally and records a settlement commit for review. It creates no Loop Plan or tasks and starts no Session. Push, merge and production retain separate approval.</p>
   <ul>{item.never.map((text) => <li key={text}>{text}</li>)}</ul>
   {item.receipt && <p role="status">{item.receipt.reason}: {item.receipt.message} {item.receipt.next}</p>}
   <button className="btn" disabled={busy || !view.canApprove || item.receipt?.status === "succeeded" || item.receipt?.status === "running"} onClick={() => void approve(item.id, item.digest)}>{busy ? "Recording approval…" : "Approve existing Plan for local review"}</button>
  </article>)}
 </section>;
}
