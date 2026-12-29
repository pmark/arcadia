/**
 * Says so when the host can't be reached (client/network.ts): what is on
 * screen is what was saved, and messages wait on this device (client/outbox.ts).
 */
import { useHostReachable } from "../client/network.ts";
import { useOutbox } from "../client/outbox.ts";

export function OfflineBar() {
  const reachable = useHostReachable();
  const waiting = useOutbox().filter((q) => !q.refused).length;
  if (reachable) return null;
  return (
    <p className="offline-bar t-small" role="status">
      No connection to Arcadia. You're seeing saved information. Drafts stay on this device.
      {waiting ? ` ${waiting} ${waiting === 1 ? "message waits" : "messages wait"} to send.` : ""}
    </p>
  );
}
