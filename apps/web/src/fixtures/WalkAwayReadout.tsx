import { useRead } from "../client/data.tsx";
import { useHostReachable } from "../client/network.ts";
import { priorityHref, useWorkPriority } from "../components/WorkPriority.tsx";
import { digestRows } from "../design/digest.ts";

/** Read-only instrumentation compiled in by the walk-away fixture build. */
export function WalkAwayReadout() {
  const online = useHostReachable();
  return online ? <ConnectedReadout /> : (
    <aside aria-label="Walk-away fixture"><p role="status">Recommendation unverified. Waiting for a fresh read.</p></aside>
  );
}

function ConnectedReadout() {
  const priority = useWorkPriority();
  const digest = useRead("digest", (source) => source.digest?.() ?? Promise.resolve(null));
  const [next, ...alternatives] = priority.data?.ranked ?? [];
  const unread = digest.state === "ready" && digest.data ? digestRows(digest.data).filter((row) => row.new) : [];
  return (
    <aside aria-label="Walk-away fixture" data-work-revision={priority.data?.revision}>
      {priority.state === "error" ? <p role="status">Recommendation unverified. Waiting for a fresh read.</p> :
        priority.state === "reading" ? <p>Reading recommendation.</p> : next && (
          <>
            <p>Recommended: {next.title}</p>
            {alternatives.length > 0 && (
              <ul aria-label="Other eligible work">
                {alternatives.map((item) => <li key={item.id}><a href={priorityHref(item)}>{item.title}</a></li>)}
              </ul>
            )}
          </>
        )}
      {unread.length > 0 && <ul aria-label="Unread recap">{unread.map((row) => <li key={row.id}>{row.title}</li>)}</ul>}
    </aside>
  );
}
