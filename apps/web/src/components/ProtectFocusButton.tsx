import { useState } from "react";
import { useSource, useWrite } from "../client/data.tsx";
import { protectFocus } from "../client/protectedFocus.ts";
import type { FocusTarget } from "../contract/operator.ts";

export function ProtectFocusButton({ target, quiet = false, label = "Protect this focus", onStarted }: { target: FocusTarget; quiet?: boolean; label?: string; onStarted?: () => void }) {
  const [minutes, setMinutes] = useState(90);
  const source = useSource();
  const { run, busy, error } = useWrite();
  return <>
    {source.beginFocus && <label>Planned return{" "}
      <select className="select" value={minutes} onChange={(event) => setMinutes(Number(event.target.value))}>
        <option value={25}>In 25 minutes</option>
        <option value={60}>In 1 hour</option>
        <option value={90}>In 90 minutes</option>
        <option value={180}>In 3 hours</option>
      </select>
    </label>}
    <button type="button" className={quiet ? "btn btn-quiet" : "btn"} disabled={busy} onClick={() => {
      void run(async (source) => {
        if (source.beginFocus) await source.beginFocus({ ...target, minutes });
        else protectFocus(target);
        onStarted?.();
      });
    }}>{label}</button>
    {error && <p role="alert">{error.message}</p>}
  </>;
}
