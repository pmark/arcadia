/**
 * What waits in the outbox (client/outbox.ts) for one Project, under its
 * composer: each message's first line, with Remove, and Send again for one
 * the host refused. Nothing when the outbox is empty.
 */
import { dropQueued, retryQueued, useOutbox } from "../client/outbox.ts";
import { useHostReachable } from "../client/network.ts";

export function OutboxList({ slug }: { slug: string | null }) {
  // Each message shows under exactly one composer: the one it was written in (one routed to
  // another Project says where it's going), or, without that, its own Project's.
  const here = slug ?? "*";
  const items = useOutbox().filter((q) => (q.from ?? q.slug) === here);
  const reachable = useHostReachable();
  if (items.length === 0) return null;
  const waiting = items.filter((q) => !q.refused).length;
  return (
    <section className="outbox stack" aria-label="Waiting to send">
      <p className="t-small" role="status" style={{ margin: 0 }}>
        {waiting > 0
          ? `${waiting === 1 ? "1 message is" : `${waiting} messages are`} saved on this device. ${reachable ? "Sending now…" : "They send by themselves when the host is back."}`
          : "The host didn't take this. Send it again or remove it."}
      </p>
      <ul className="stack outbox-list">
        {items.map((q) => {
          const line = q.words.split("\n")[0].slice(0, 120);
          return (
            <li key={q.id} className="row outbox-item" data-state={q.refused ? "refused" : "waiting"}>
              <span className="grow t-small outbox-words">{line}</span>
              {q.slug !== slug && <span className="t-small outbox-to">to {q.slug}</span>}
              {q.refused && (
                <button type="button" className="btn btn-quiet" onClick={() => retryQueued(q.id)} aria-label={`Send again: ${line}`}>
                  Send again
                </button>
              )}
              <button type="button" className="btn btn-quiet" onClick={() => dropQueued(q.id)} aria-label={`Remove from the outbox: ${line}`}>
                Remove
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
