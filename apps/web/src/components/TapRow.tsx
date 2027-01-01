import { useState, type ReactNode } from "react";
import { Chevron } from "./Chevron.tsx";

/** A whole row to press, with a chevron at its end: a link with `to`, else a button. */
export function TapRow({ to, onPress, children }: { to?: string; onPress?: () => void; children: ReactNode }) {
  const inside = <><span className="grow">{children}</span><Chevron open={false} /></>;
  return to ? <a className="tap-row" href={to}>{inside}</a> : <button type="button" className="tap-row" onClick={onPress}>{inside}</button>;
}

/** What is rarely needed, one row until it's wanted (DESIGN.md §5a, Folds). */
export function TapFold({ title, className = "", starts = false, children }: { title: ReactNode; className?: string; /** Open from the start. */ starts?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(starts);
  return (
    <details className={`tap-fold ${className}`.trim()} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="tap-row"><span className="row grow">{title}</span><Chevron open={open} /></summary>
      <div className="tap-inside">{children}</div>
    </details>
  );
}
