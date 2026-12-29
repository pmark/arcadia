import { useState } from "react";
import { useSource, useWrite } from "../client/data.tsx";
import { protectFocus } from "../client/protectedFocus.ts";
import type { FocusTarget } from "../contract/operator.ts";

/** `before` runs just before the focus starts (picking set-aside work up restores its kept working record). */
export function ProtectFocusButton({ target, quiet = false, label = "Protect this focus", before }: { target: FocusTarget; quiet?: boolean; label?: string; before?: () => void }) {
  const [minutes, setMinutes] = useState(90);
  const source = useSource();
  const { run, busy, error } = useWrite();
  return <>
    {source.beginFocus && <label>Planned return{" "}
      <select value={minutes} onChange={(event) => setMinutes(Number(event.target.value))}>
        <option value={25}>In 25 minutes</option>
        <option value={60}>In 1 hour</option>
        <option value={90}>In 90 minutes</option>
        <option value={180}>In 3 hours</option>
      </select>
    </label>}
    <button type="button" className={quiet ? "btn btn-quiet" : "btn"} disabled={busy} onClick={() => {
      void run(async (source) => {
        before?.();
        if (source.beginFocus) await source.beginFocus({ ...target, minutes });
        else protectFocus(target);
      });
    }}>{label}</button>
    {error && <p role="alert">{error.message}</p>}
  </>;
}
