import { useState } from "react";
import type { ProjectSetUp } from "../contract/operator.ts";
import { useWrite } from "../client/data.tsx";
import { href } from "../client/router.ts";

/**
 * One press gives a board project its coordinator (OperatorSource.setUpProject):
 * Arcadia finds its checkout on this computer and registers it, writing
 * nothing in the repository. When there is no single checkout, the copies it
 * found are offered as one-press choices, with New project for any other folder.
 */
export function SetUpProject({ slug, title }: { slug: string; title: string }) {
  const { run, busy, error } = useWrite();
  const [answer, setAnswer] = useState<ProjectSetUp | null>(null);
  const setUp = (folder?: string) => void run((s) => s.setUpProject(slug, folder ?? null)).then((value) => value && setAnswer(value));
  if (answer?.state === "registered") {
    return (
      <p className="t-small" role="status" style={{ margin: 0 }}>
        {answer.title} is set up in {answer.shown}.
      </p>
    );
  }
  return (
    <section className="stack" aria-label={`Set up ${title}`}>
      {answer?.state === "choose" ? (
        <>
          <p className="t-small" style={{ margin: 0 }}>{answer.reason}</p>
          {answer.candidates.length > 0 && (
            <span className="row-tight" style={{ flexWrap: "wrap" }}>
              {answer.candidates.map((c) => (
                <button key={c.path} type="button" className="btn btn-wrap" disabled={busy} onClick={() => setUp(c.path)} title={c.path}>
                  Use {c.shown}
                </button>
              ))}
            </span>
          )}
          <a className="t-small" href={href({ name: "new" })}>Pick another folder</a>
        </>
      ) : (
        <span className="row-tight">
          <button type="button" className="btn" disabled={busy} onClick={() => setUp()}>
            Set up {title}
          </button>
          <span className="t-small">It has no coordinator yet.</span>
        </span>
      )}
      {error && <p className="t-small" role="alert" style={{ margin: 0 }}>{error.message}</p>}
    </section>
  );
}
