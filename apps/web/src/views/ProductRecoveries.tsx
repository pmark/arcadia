import { withoutCode } from "../design/titles.ts";
import type { ProductRecovery, RecoveryEvidence } from "../../../../src/loop/productRecovery.ts";
import { href } from "../client/router.ts";

const statusText = { open: "Open", recovered: "Recovery confirmed", "false-alarm": "False alarm · closed automatically" };

function DateOfRecord({ at }: { at: string }) {
  return <time dateTime={at}>{new Date(at).toLocaleString()}</time>;
}

function Stage({ title, rows, project, missing }: { title: string; rows: RecoveryEvidence[]; project: string; missing?: string }) {
  return <li>
    <h4>{title}</h4>
    {rows.length ? <ul className="vision-list">{rows.map((row, index) => {
      const sheet = row.card ? { kind: "card" as const, id: row.card } : row.task ? { kind: "task" as const, id: row.task } : null;
      return <li key={`${row.record}:${row.at}:${index}`}>
        {sheet ? <a href={href({ name: "project", slug: project, tab: "map", sheet })}>{row.record}</a> : row.record}
        {" · "}<DateOfRecord at={row.at} />. {row.detail}
      </li>;
    })}</ul> : null}
    {missing && <p>{missing}</p>}
  </li>;
}

export function ProductRecoveries({ rows }: { rows?: ProductRecovery[] | null }) {
  return <section aria-labelledby="product-recoveries">
    <h2 id="product-recoveries">Customer recoveries</h2>
    {!rows ? <p>Product recovery records are unavailable.</p> : rows.length === 0 ? <p>No customer outages are recorded here.</p>
      : rows.map((row) => <article key={row.id} className="vision-inset">
        <h3>{withoutCode(row.title)} · {statusText[row.status]}</h3>
        {row.channel && <p>{row.channel.replace(/^site:/, "").replace(/^app-store:/, "App Store · ")}</p>}
        {row.investigation && <p>{row.investigation}</p>}
        {row.next && <p><strong>{row.next.owner}</strong> · {row.next.investigation}</p>}
        <details>
          <summary>Recovery records · <DateOfRecord at={row.harm.at} /></summary>
          <ol className="vision-list">
            <Stage title="Customer harm" rows={[row.harm]} project={row.project} />
            <Stage title="Reproduction" rows={row.reproduction ? [row.reproduction] : []} project={row.project} missing={row.reproduction ? undefined : "No reproduction recorded."} />
            <Stage title="Tests" rows={row.tests} project={row.project} missing={row.tests.length ? undefined : "No linked test results recorded."} />
            <Stage title="Approval" rows={row.approvals} project={row.project} missing={row.approvals.length ? undefined : "No linked release approval recorded."} />
            <Stage title="Release" rows={[...(row.release ? [row.release] : []), ...(row.releaseCheck ? [row.releaseCheck] : [])]}
              project={row.project} missing={row.release ? undefined : "No release recorded during this outage."} />
            <Stage title={row.release ? "After release" : "Customer evidence"} rows={row.customers}
              project={row.project} missing={row.customers.length ? undefined : "No customer recovery evidence recorded."} />
          </ol>
          {row.workReference && <p>To link recovery work, put <code>{row.workReference}</code> in its task title.</p>}
        </details>
      </article>)}
  </section>;
}
