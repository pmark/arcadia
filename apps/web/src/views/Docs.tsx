import { useRead } from "../client/data.tsx";
import { href } from "../client/router.ts";
import { Reading, Failed } from "../components/Reading.tsx";
import { DocGlyph } from "./Conversation.tsx";
import { DraftPanel } from "../components/DraftPanel.tsx";

/** The Project's memory: docs/, as its one index file groups it. */
export function DocsList({ slug }: { slug: string }) {
  const docs = useRead(`docs:${slug}`, (s) => s.docs(slug));
  if (!docs.data) return docs.state === "error" ? <Failed error={docs.error} /> : <Reading what="the docs index" />;
  const sections = [...new Set(docs.data.entries.map((e) => e.section))];
  return (
    <div className="stack-group">
      <DraftPanel project={slug} place="docs" />
      <p className="t-label" style={{ margin: 0 }} title="The index every note is listed in">
        {docs.data.indexPath}
      </p>
      {sections.map((section) => (
        <section key={section} className="stack" aria-label={section}>
          <h3 className="t-label" style={{ margin: 0 }}>
            {section}
          </h3>
          {docs.data!.entries
            .filter((e) => e.section === section)
            .map((e) =>
              e.report && (e.report.state === "missing" || !e.report.revision) ? (
                // Nothing verified to open yet (a first delivery pending) or any more (missing): say so, and offer no link.
                <div key={e.path} className="node" title={e.path}>
                  <DocGlyph />
                  <span className="grow stack" style={{ gap: 0 }}>
                    <span>{e.title}</span>
                    <span className="t-small clip-line" title={e.description}>{e.description}</span>
                  </span>
                  <span className="t-label">{e.report.state}</span>
                </div>
              ) : (
                <a key={e.path} className="node" href={href({ name: "project", slug, tab: "docs", sheet: { kind: "doc", id: e.path } })} title={e.path}>
                  <DocGlyph />
                  <span className="grow stack" style={{ gap: 0 }}>
                    <span>{e.title}</span>
                    <span className="t-small clip-line" title={e.description}>{e.description}</span>
                  </span>
                  {e.report?.revision && <span className="t-label">{`revision ${e.report.revision.number}${e.report.state === "pending" ? ", next pending" : ""}`}</span>}
                </a>
              )
            )}
        </section>
      ))}
    </div>
  );
}
