import type { ReactNode } from "react";

/** One kind of thing that can leave the list: a card of its own, saying what it is before it asks anything. */
export function Part({ title, line, children }: { title: string; line?: string; children: ReactNode }) {
  return (
    <section className="panel zen-panel stack next-part">
      <div className="stack">
        <h3 className="t-title">{title}</h3>
        {line && <p className="zen-line">{line}</p>}
      </div>
      {children}
    </section>
  );
}
